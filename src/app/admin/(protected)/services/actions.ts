"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import {
  deleteServiceImageByUrl,
  parseServiceImageField,
} from "@/lib/service-images";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import type { ServiceFormState } from "./form-state";

const PRICE_TYPES = ["fixed", "dual", "starting", "range", "trial", "quote"];

type ParsedInt = { ok: true; value: number | null } | { ok: false };

type ServiceValues = {
  name: string;
  description: string | null;
  category_id: string;
  price_type: string;
  price: number | null;
  price_male: number | null;
  price_max: number | null;
  trial_price: number | null;
  duration_minutes: number;
  deposit_amount: number | null;
  is_displayed: boolean;
  is_bookable: boolean;
  consult_first: boolean;
  is_active: boolean;
  aftercare_days: number | null;
  aftercare_text: string | null;
  sort_order: number | null;
};

function parseOptionalInt(value: FormDataEntryValue | null): ParsedInt {
  const text = String(value ?? "").trim();
  if (!text) return { ok: true, value: null };
  if (!/^-?\d+$/.test(text)) return { ok: false };
  const parsed = Number(text);
  if (!Number.isSafeInteger(parsed)) return { ok: false };
  return { ok: true, value: parsed };
}

function checkAmount(
  value: number | null,
  label: string,
  required: boolean,
): string | null {
  if (value === null) return required ? `請填寫${label}。` : null;
  if (value < 0) return `${label}不可小於 0。`;
  return null;
}

async function getShopId(supabase: SupabaseClient): Promise<string | null> {
  const { data, error } = await supabase
    .from("shops")
    .select("id")
    .eq("is_active", true)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (error || !data) return null;
  return data.id as string;
}

async function nextSortOrderInCategory(
  supabase: SupabaseClient,
  shopId: string,
  categoryId: string,
): Promise<number> {
  const { data, error } = await supabase
    .from("services")
    .select("sort_order")
    .eq("shop_id", shopId)
    .eq("category_id", categoryId);

  if (error || !data || data.length === 0) return 1;
  return Math.max(...data.map((row) => Number(row.sort_order) || 0)) + 1;
}

function revalidateServicePages(serviceId?: string) {
  revalidatePath("/admin/services");
  revalidatePath("/admin/services/[id]", "page");
  revalidatePath("/admin/(protected)/services/[id]", "page");
  if (serviceId) {
    revalidatePath(`/admin/services/${serviceId}`);
  }
  revalidatePath("/admin/categories");
  revalidatePath("/admin");
  revalidatePath("/services");
  revalidatePath("/services/[categoryId]", "page");
  revalidatePath("/services/item/[id]", "page");
  revalidatePath("/book/[serviceId]", "page");
  revalidatePath("/");
}

type ValidatedCategory = {
  id: string;
  parent_id: string | null;
  name: string;
};

async function validateServiceCategory(
  supabase: SupabaseClient,
  shopId: string,
  categoryId: string,
): Promise<{ error: string } | { category: ValidatedCategory }> {
  const { data: category, error: categoryError } = await supabase
    .from("service_categories")
    .select("id, parent_id, name")
    .eq("id", categoryId)
    .eq("shop_id", shopId)
    .maybeSingle();

  if (categoryError || !category) {
    return { error: "所選的分類不存在，請重新選擇。" };
  }

  const row = category as ValidatedCategory;
  if (row.parent_id) {
    const { data: parent, error: parentError } = await supabase
      .from("service_categories")
      .select("id, parent_id")
      .eq("id", row.parent_id)
      .eq("shop_id", shopId)
      .maybeSingle();
    if (parentError || !parent) {
      return { error: "所選的分類不存在，請重新選擇。" };
    }
    if ((parent as { parent_id: string | null }).parent_id) {
      return { error: "分類只支援大分類與次分類兩層，請重新選擇次分類。" };
    }
    return { category: row };
  }

  const { count, error: childError } = await supabase
    .from("service_categories")
    .select("id", { count: "exact", head: true })
    .eq("shop_id", shopId)
    .eq("parent_id", row.id);

  if (childError) {
    return { error: "檢查分類資料時發生錯誤，請稍後再試。" };
  }
  if ((count ?? 0) > 0) {
    return {
      error: "這個大分類已有次分類，請選擇要歸入的次分類。",
    };
  }

  return { category: row };
}

function redirectToList(
  type: "success" | "error",
  message: string,
  returnCategory: string,
): never {
  const query = new URLSearchParams({
    type,
    notice: message,
    t: String(Date.now()),
  });
  if (returnCategory) {
    query.set("category", returnCategory);
  }
  redirect(`/admin/services?${query.toString()}`);
}

type SwitchFallbacks = {
  is_displayed: boolean;
  is_bookable: boolean;
  consult_first: boolean;
  is_active: boolean;
};

function readSwitch(
  formData: FormData,
  name: keyof SwitchFallbacks,
  fallback: boolean,
): boolean {
  const values = formData.getAll(name).map((entry) => String(entry));
  if (values.length === 0) return fallback;
  return values.includes("true");
}

function buildServiceValues(
  formData: FormData,
  switchFallbacks?: SwitchFallbacks,
): { error: string } | { values: ServiceValues } {
  const name = String(formData.get("name") ?? "").trim();
  if (!name) return { error: "請輸入服務名稱。" };

  const description = String(formData.get("description") ?? "").trim();

  const categoryId = String(formData.get("category_id") ?? "").trim();
  if (!categoryId) return { error: "請選擇所屬分類。" };

  const priceType = String(formData.get("price_type") ?? "");
  if (!PRICE_TYPES.includes(priceType)) {
    return { error: "價格類型不正確。" };
  }

  const rawPrice = parseOptionalInt(formData.get("price"));
  const rawPriceMale = parseOptionalInt(formData.get("price_male"));
  const rawPriceMax = parseOptionalInt(formData.get("price_max"));
  const rawTrialPrice = parseOptionalInt(formData.get("trial_price"));

  if (
    !rawPrice.ok ||
    !rawPriceMale.ok ||
    !rawPriceMax.ok ||
    !rawTrialPrice.ok
  ) {
    return { error: "價格欄位必須是整數（新台幣元），不可含小數或文字。" };
  }

  let price: number | null = null;
  let priceMale: number | null = null;
  let priceMax: number | null = null;
  let trialPrice: number | null = null;

  if (priceType === "fixed") {
    const error = checkAmount(rawPrice.value, "金額", true);
    if (error) return { error };
    price = rawPrice.value;
  } else if (priceType === "dual") {
    const ladyError = checkAmount(rawPrice.value, "Lady 價格", true);
    if (ladyError) return { error: ladyError };
    const manError = checkAmount(rawPriceMale.value, "Man 價格", true);
    if (manError) return { error: manError };
    price = rawPrice.value;
    priceMale = rawPriceMale.value;
  } else if (priceType === "starting") {
    const error = checkAmount(rawPrice.value, "起價", true);
    if (error) return { error };
    price = rawPrice.value;
  } else if (priceType === "range") {
    const minError = checkAmount(rawPrice.value, "最低價格", true);
    if (minError) return { error: minError };
    const maxError = checkAmount(rawPriceMax.value, "最高價格", true);
    if (maxError) return { error: maxError };
    if (
      rawPrice.value !== null &&
      rawPriceMax.value !== null &&
      rawPriceMax.value < rawPrice.value
    ) {
      return { error: "最高價格不可小於最低價格。" };
    }
    price = rawPrice.value;
    priceMax = rawPriceMax.value;
  } else if (priceType === "trial") {
    const originalError = checkAmount(rawPrice.value, "原價", true);
    if (originalError) return { error: originalError };
    const trialError = checkAmount(rawTrialPrice.value, "體驗價", true);
    if (trialError) return { error: trialError };
    price = rawPrice.value;
    trialPrice = rawTrialPrice.value;
  }

  const rawDuration = parseOptionalInt(formData.get("duration_minutes"));
  if (!rawDuration.ok || rawDuration.value === null) {
    return { error: "請填寫時長（分鐘），且必須是整數。" };
  }
  const durationMinutes = rawDuration.value;
  if (durationMinutes < 30) {
    return { error: "時長不可小於 30 分鐘。" };
  }
  if (durationMinutes % 30 !== 0) {
    return { error: "時長必須是 30 分鐘的倍數。" };
  }

  const rawDeposit = parseOptionalInt(formData.get("deposit_amount"));
  if (!rawDeposit.ok) {
    return { error: "訂金必須是整數（新台幣元），可留空。" };
  }
  if (rawDeposit.value !== null && rawDeposit.value < 0) {
    return { error: "訂金不可小於 0。" };
  }

  const rawAftercareDays = parseOptionalInt(formData.get("aftercare_days"));
  if (!rawAftercareDays.ok) {
    return { error: "售後天數必須是整數，可留空。" };
  }
  if (rawAftercareDays.value !== null && rawAftercareDays.value < 0) {
    return { error: "售後天數不可小於 0。" };
  }

  const rawSortOrder = parseOptionalInt(formData.get("sort_order"));
  if (!rawSortOrder.ok) {
    return { error: "排序值必須是整數，可留空。" };
  }

  const aftercareText = String(formData.get("aftercare_text") ?? "").trim();
  const fallbacks: SwitchFallbacks = switchFallbacks ?? {
    is_displayed: false,
    is_bookable: false,
    consult_first: false,
    is_active: false,
  };
  const isDisplayed = readSwitch(formData, "is_displayed", fallbacks.is_displayed);
  const isBookable = readSwitch(formData, "is_bookable", fallbacks.is_bookable);
  const consultFirst = readSwitch(
    formData,
    "consult_first",
    fallbacks.consult_first,
  );
  const isActive = readSwitch(formData, "is_active", fallbacks.is_active);

  return {
    values: {
      name,
      description: description || null,
      category_id: categoryId,
      price_type: priceType,
      price,
      price_male: priceMale,
      price_max: priceMax,
      trial_price: trialPrice,
      duration_minutes: durationMinutes,
      deposit_amount: rawDeposit.value,
      is_displayed: isDisplayed,
      is_bookable: isBookable,
      consult_first: consultFirst,
      is_active: isActive,
      aftercare_days: rawAftercareDays.value,
      aftercare_text: aftercareText || null,
      sort_order: rawSortOrder.value,
    },
  };
}

export async function createServiceAction(
  _prevState: ServiceFormState,
  formData: FormData,
): Promise<ServiceFormState> {
  if (!(await isAdminAuthenticated())) {
    redirect("/admin/login");
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return { error: "尚未設定 Supabase 環境變數，無法儲存。" };
  }

  const shopId = await getShopId(supabase);
  if (!shopId) {
    return { error: "找不到目前店家資料，請確認資料庫已有店家。" };
  }

  const returnCategory = String(formData.get("returnCategory") ?? "").trim();

  const built = buildServiceValues(formData);
  if ("error" in built) return built;
  const values = built.values;

  const imageField = parseServiceImageField(formData);
  if ("error" in imageField) return { error: imageField.error };
  const imageUrl = "value" in imageField ? imageField.value : null;

  const categoryCheck = await validateServiceCategory(
    supabase,
    shopId,
    values.category_id,
  );
  if ("error" in categoryCheck) return categoryCheck;

  const sortOrder =
    values.sort_order ??
    (await nextSortOrderInCategory(supabase, shopId, values.category_id));

  const { error } = await supabase.from("services").insert({
    shop_id: shopId,
    ...values,
    image_url: imageUrl,
    sort_order: sortOrder,
  });

  if (error) {
    return { error: "新增服務項目失敗，請稍後再試。" };
  }

  revalidateServicePages();
  redirectToList(
    "success",
    `已新增服務項目「${values.name}」。`,
    values.category_id || returnCategory,
  );
}

export async function updateServiceAction(
  _prevState: ServiceFormState,
  formData: FormData,
): Promise<ServiceFormState> {
  if (!(await isAdminAuthenticated())) {
    redirect("/admin/login");
  }

  const serviceId = String(formData.get("serviceId") ?? "").trim();
  const returnCategory = String(formData.get("returnCategory") ?? "").trim();

  if (!serviceId) {
    return { error: "缺少服務項目資訊，請返回清單後再試。" };
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return { error: "尚未設定 Supabase 環境變數，無法儲存。" };
  }

  const shopId = await getShopId(supabase);
  if (!shopId) {
    return { error: "找不到目前店家資料，請確認資料庫已有店家。" };
  }

  const { data: existing, error: existingError } = await supabase
    .from("services")
    .select(
      "id, image_url, is_displayed, is_bookable, consult_first, is_active",
    )
    .eq("id", serviceId)
    .eq("shop_id", shopId)
    .maybeSingle();

  if (existingError || !existing) {
    return { error: "找不到要更新的服務項目，請返回清單後再試。" };
  }

  const existingSwitchValues = existing as {
    id: string;
    image_url: string | null;
    is_displayed: boolean;
    is_bookable: boolean;
    consult_first: boolean;
    is_active: boolean;
  };
  const built = buildServiceValues(formData, {
    is_displayed: existingSwitchValues.is_displayed,
    is_bookable: existingSwitchValues.is_bookable,
    consult_first: existingSwitchValues.consult_first,
    is_active: existingSwitchValues.is_active,
  });
  if ("error" in built) return built;
  const values = built.values;

  const imageField = parseServiceImageField(formData);
  if ("error" in imageField) return { error: imageField.error };
  const previousImageUrl =
    (existing as { image_url?: string | null }).image_url ?? null;
  const nextImageUrl =
    "omitted" in imageField ? previousImageUrl : imageField.value;

  const categoryCheck = await validateServiceCategory(
    supabase,
    shopId,
    values.category_id,
  );
  if ("error" in categoryCheck) return categoryCheck;

  const { error: updateError } = await supabase
    .from("services")
    .update({
      ...values,
      image_url: nextImageUrl,
      sort_order: values.sort_order ?? 0,
      updated_at: new Date().toISOString(),
    })
    .eq("id", serviceId)
    .eq("shop_id", shopId);

  if (updateError) {
    return { error: "儲存失敗，請稍後再試。" };
  }

  if (previousImageUrl && previousImageUrl !== nextImageUrl) {
    await deleteServiceImageByUrl(supabase, previousImageUrl);
  }

  revalidateServicePages(serviceId);
  redirectToList(
    "success",
    `已儲存服務項目「${values.name}」。`,
    values.category_id || returnCategory,
  );
}

// 預留：未來建立預約資料表後，改為檢查該服務是否有預約歷史；有紀錄時只能停用不可刪除
async function checkAppointmentHistory(
  supabase: SupabaseClient,
  serviceId: string,
): Promise<"none" | "has" | "unknown"> {
  const { count, error } = await supabase
    .from("appointments")
    .select("id", { count: "exact", head: true })
    .eq("service_id", serviceId);

  if (error) {
    const message = error.message ?? "";
    const isMissingTable =
      error.code === "42P01" ||
      error.code === "PGRST205" ||
      /could not find the table|does not exist/i.test(message);
    // 尚未建立 appointments 資料表時，視為尚無預約紀錄
    return isMissingTable ? "none" : "unknown";
  }

  return (count ?? 0) > 0 ? "has" : "none";
}

export async function deleteServiceAction(formData: FormData): Promise<void> {
  if (!(await isAdminAuthenticated())) {
    redirect("/admin/login");
  }

  const returnCategory = String(formData.get("returnCategory") ?? "").trim();
  const serviceId = String(formData.get("serviceId") ?? "").trim();

  if (!serviceId) {
    redirectToList("error", "缺少服務項目資訊，請返回清單後再試。", returnCategory);
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    redirectToList("error", "尚未設定 Supabase 環境變數，無法刪除。", returnCategory);
  }

  const shopId = await getShopId(supabase);
  if (!shopId) {
    redirectToList(
      "error",
      "找不到目前店家資料，請確認資料庫已有店家。",
      returnCategory,
    );
  }

  const { data: existing, error: existingError } = await supabase
    .from("services")
    .select("id, name, image_url")
    .eq("id", serviceId)
    .eq("shop_id", shopId)
    .maybeSingle();

  if (existingError || !existing) {
    redirectToList(
      "error",
      "找不到要刪除的服務項目，可能已被移除。",
      returnCategory,
    );
  }

  const history = await checkAppointmentHistory(supabase, serviceId);
  if (history === "has") {
    redirectToList(
      "error",
      `「${String(existing.name)}」已有預約紀錄，為保留歷史資料無法刪除；請改為停用（關閉「啟用」開關）。`,
      returnCategory,
    );
  }
  if (history === "unknown") {
    redirectToList(
      "error",
      "檢查預約紀錄時發生錯誤，請稍後再試。",
      returnCategory,
    );
  }

  const { error: deleteError } = await supabase
    .from("services")
    .delete()
    .eq("id", serviceId)
    .eq("shop_id", shopId);

  if (deleteError) {
    redirectToList("error", "刪除服務項目失敗，請稍後再試。", returnCategory);
  }

  await deleteServiceImageByUrl(
    supabase,
    (existing as { image_url?: string | null }).image_url,
  );

  revalidateServicePages(serviceId);
  redirectToList(
    "success",
    `已刪除服務項目「${String(existing.name)}」。`,
    returnCategory,
  );
}
