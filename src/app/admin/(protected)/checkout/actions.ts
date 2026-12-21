"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import { todayInTaipei } from "@/lib/calendar";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  PAYMENT_METHODS,
  type CheckoutActionResult,
  type CheckoutItemInput,
  type CheckoutPaymentInput,
  type CreateCheckoutInput,
  type PaymentMethod,
} from "./types";

const ITEM_KINDS = ["service", "product", "manual"] as const;

export type VoidCheckoutResult = { ok: true } | { ok: false; error: string };

async function requireAdminOrRedirect() {
  if (!(await isAdminAuthenticated())) {
    redirect("/admin/login");
  }
}

function isMissingCheckoutTable(error: {
  code?: string;
  message?: string;
} | null): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  return /relation .* does not exist|could not find the table/i.test(
    error.message ?? "",
  );
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

type ValidatedItem = {
  kind: CheckoutItemInput["kind"];
  name: string;
  unit_price: number;
  quantity: number;
  amount: number;
  service_id: string | null;
};

function validateItems(
  rawItems: CheckoutItemInput[] | undefined,
): { ok: true; items: ValidatedItem[] } | { ok: false; error: string } {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return { ok: false, error: "請至少新增一個結帳項目。" };
  }
  if (rawItems.length > 50) {
    return { ok: false, error: "結帳項目過多，請分批處理。" };
  }

  const items: ValidatedItem[] = [];
  for (let index = 0; index < rawItems.length; index += 1) {
    const raw = rawItems[index];
    const label = `第 ${index + 1} 個項目`;
    if (!raw || typeof raw !== "object") {
      return { ok: false, error: `${label}格式不正確。` };
    }
    const kind = raw.kind;
    if (!ITEM_KINDS.includes(kind)) {
      return { ok: false, error: `${label}的類型不正確。` };
    }
    const name = String(raw.name ?? "").trim();
    if (!name) {
      return { ok: false, error: `${label}缺少名稱。` };
    }
    if (name.length > 120) {
      return { ok: false, error: `${label}名稱不可超過 120 個字。` };
    }
    if (!isNonNegativeInt(raw.unitPrice)) {
      return { ok: false, error: `${label}的金額需為 0 以上的整數。` };
    }
    const quantity = raw.quantity ?? 1;
    if (!isPositiveInt(quantity) || quantity > 999) {
      return { ok: false, error: `${label}的數量不正確。` };
    }
    const amount = raw.unitPrice * quantity;
    if (!Number.isSafeInteger(amount)) {
      return { ok: false, error: `${label}的金額過大。` };
    }
    const serviceId =
      kind === "service" && typeof raw.serviceId === "string" && raw.serviceId
        ? raw.serviceId
        : null;
    items.push({
      kind,
      name,
      unit_price: raw.unitPrice,
      quantity,
      amount,
      service_id: serviceId,
    });
  }

  return { ok: true, items };
}

function validatePayments(
  rawPayments: CheckoutPaymentInput[] | undefined,
  total: number,
): { ok: true; payments: { method: PaymentMethod; amount: number }[] } | { ok: false; error: string } {
  const list = Array.isArray(rawPayments) ? rawPayments : [];
  const payments: { method: PaymentMethod; amount: number }[] = [];

  for (let index = 0; index < list.length; index += 1) {
    const raw = list[index];
    if (!raw || typeof raw !== "object") {
      return { ok: false, error: "付款資料格式不正確。" };
    }
    if (!PAYMENT_METHODS.includes(raw.method)) {
      return { ok: false, error: "付款方式不正確。" };
    }
    if (!isNonNegativeInt(raw.amount)) {
      return { ok: false, error: "付款金額需為 0 以上的整數。" };
    }
    // 金額 0 的付款列視為未填；應付 0 元時允許完全沒有付款方式
    if (raw.amount === 0) continue;
    payments.push({ method: raw.method, amount: raw.amount });
  }

  if (payments.length > 20) {
    return { ok: false, error: "付款筆數過多。" };
  }

  const paid = payments.reduce((sum, payment) => sum + payment.amount, 0);
  if (paid !== total) {
    const diff = total - paid;
    return {
      ok: false,
      error:
        diff > 0
          ? `付款合計 NT$ ${paid.toLocaleString("zh-TW")}，尚差 NT$ ${diff.toLocaleString("zh-TW")}（應付 NT$ ${total.toLocaleString("zh-TW")}）。`
          : `付款合計 NT$ ${paid.toLocaleString("zh-TW")}，超出應付 NT$ ${(-diff).toLocaleString("zh-TW")}（應付 NT$ ${total.toLocaleString("zh-TW")}）。`,
    };
  }

  return { ok: true, payments };
}

async function resolveServiceIds(
  supabase: SupabaseClient,
  shopId: string,
  items: ValidatedItem[],
): Promise<{ ok: true; items: ValidatedItem[] } | { ok: false; error: string }> {
  const requested = Array.from(
    new Set(
      items
        .map((item) => item.service_id)
        .filter((value): value is string => Boolean(value)),
    ),
  );
  if (requested.length === 0) return { ok: true, items };

  const { data, error } = await supabase
    .from("services")
    .select("id")
    .eq("shop_id", shopId)
    .in("id", requested);
  if (error) {
    return { ok: false, error: "讀取服務資料失敗，請稍後再試。" };
  }
  const validIds = new Set(
    ((data ?? []) as { id: string }[]).map((row) => row.id),
  );
  return {
    ok: true,
    items: items.map((item) => ({
      ...item,
      service_id:
        item.service_id && validIds.has(item.service_id)
          ? item.service_id
          : null,
    })),
  };
}

export async function createCheckoutAction(
  input: CreateCheckoutInput,
): Promise<CheckoutActionResult> {
  await requireAdminOrRedirect();

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return { ok: false, error: "尚未設定 Supabase 環境變數。" };
  }

  const shop = await getCurrentShopSettings();
  if (!shop) {
    return { ok: false, error: "找不到目前店家資料。" };
  }

  const appointmentId =
    typeof input.appointmentId === "string" && input.appointmentId.trim()
      ? input.appointmentId.trim()
      : null;

  let staffId: string;
  let customerId: string | null = null;

  if (appointmentId) {
    const { data: appointment, error: appointmentError } = await supabase
      .from("appointments")
      .select("id, staff_id, customer_id, status")
      .eq("id", appointmentId)
      .eq("shop_id", shop.id)
      .maybeSingle();

    if (appointmentError) {
      return { ok: false, error: "讀取預約資料失敗，請稍後再試。" };
    }
    if (!appointment) {
      return { ok: false, error: "找不到這筆預約。" };
    }
    if (appointment.status === "completed") {
      return { ok: false, error: "這筆已結帳，不可重複結帳。" };
    }
    if (appointment.status !== "confirmed") {
      return { ok: false, error: "只有已確認的預約可以結帳。" };
    }

    // 伺服器端再確認一次：預約就算被改回 confirmed，只要已有 completed 結帳就擋下
    const { data: existingCheckout, error: existingCheckoutError } =
      await supabase
        .from("checkouts")
        .select("id")
        .eq("shop_id", shop.id)
        .eq("appointment_id", appointmentId)
        .eq("status", "completed")
        .limit(1)
        .maybeSingle();

    if (existingCheckoutError) {
      if (isMissingCheckoutTable(existingCheckoutError)) {
        return {
          ok: false,
          error:
            "資料庫尚未套用結帳 migration，請先執行 supabase/migrations/20261221_0007_checkout.sql。",
        };
      }
      return { ok: false, error: "讀取結帳紀錄失敗，請稍後再試。" };
    }
    if (existingCheckout) {
      return { ok: false, error: "這筆已結帳，不可重複結帳。" };
    }

    staffId = appointment.staff_id;
    customerId = appointment.customer_id ?? null;
  } else {
    staffId = typeof input.staffId === "string" ? input.staffId.trim() : "";
    if (!staffId) {
      return { ok: false, error: "請選擇美容師。" };
    }
    const { data: staff, error: staffError } = await supabase
      .from("staff_members")
      .select("id")
      .eq("id", staffId)
      .eq("shop_id", shop.id)
      .maybeSingle();
    if (staffError) {
      return { ok: false, error: "讀取人員資料失敗，請稍後再試。" };
    }
    if (!staff) {
      return { ok: false, error: "找不到指定的美容師。" };
    }
  }

  const validatedItems = validateItems(input.items);
  if (!validatedItems.ok) return validatedItems;
  const resolvedItems = await resolveServiceIds(
    supabase,
    shop.id,
    validatedItems.items,
  );
  if (!resolvedItems.ok) return resolvedItems;
  const items = resolvedItems.items;

  const subtotal = items.reduce((sum, item) => sum + item.amount, 0);
  if (!isNonNegativeInt(input.discount)) {
    return { ok: false, error: "折扣金額需為 0 以上的整數。" };
  }
  const discount = input.discount;
  if (discount > subtotal) {
    return { ok: false, error: "折扣金額不可超過小計。" };
  }
  const total = subtotal - discount;

  const validatedPayments = validatePayments(input.payments, total);
  if (!validatedPayments.ok) return validatedPayments;
  const payments = validatedPayments.payments;

  const note = String(input.note ?? "").trim().slice(0, 500) || null;

  const { data: checkoutRow, error: checkoutError } = await supabase
    .from("checkouts")
    .insert({
      shop_id: shop.id,
      appointment_id: appointmentId,
      customer_id: customerId,
      staff_id: staffId,
      subtotal,
      discount,
      total,
      status: "completed",
      note,
    })
    .select("id")
    .single();

  if (checkoutError || !checkoutRow) {
    if (isMissingCheckoutTable(checkoutError)) {
      return {
        ok: false,
        error:
          "資料庫尚未套用結帳 migration，請先執行 supabase/migrations/20261221_0007_checkout.sql。",
      };
    }
    if (checkoutError?.code === "23505") {
      return { ok: false, error: "這筆已結帳，不可重複結帳。" };
    }
    return { ok: false, error: "建立結帳紀錄失敗，請稍後再試。" };
  }

  const checkoutId = String(checkoutRow.id);

  const rollback = async () => {
    await supabase.from("checkouts").delete().eq("id", checkoutId);
  };

  const insertTasks = [
    supabase.from("checkout_items").insert(
      items.map((item) => ({
        checkout_id: checkoutId,
        shop_id: shop.id,
        kind: item.kind,
        name: item.name,
        unit_price: item.unit_price,
        quantity: item.quantity,
        amount: item.amount,
        service_id: item.service_id,
      })),
    ),
  ];
  if (payments.length > 0) {
    insertTasks.push(
      supabase.from("checkout_payments").insert(
        payments.map((payment) => ({
          checkout_id: checkoutId,
          shop_id: shop.id,
          method: payment.method,
          amount: payment.amount,
        })),
      ),
    );
  }

  const insertResults = await Promise.all(insertTasks);
  const childError =
    insertResults.find((result) => result.error)?.error ?? null;
  if (childError) {
    await rollback();
    return { ok: false, error: "儲存結帳項目或付款失敗，請稍後再試。" };
  }

  if (appointmentId) {
    const { data: updatedAppointments, error: updateError } = await supabase
      .from("appointments")
      .update({
        status: "completed",
        updated_at: new Date().toISOString(),
      })
      .eq("id", appointmentId)
      .eq("shop_id", shop.id)
      .eq("status", "confirmed")
      .select("id");

    if (updateError || !updatedAppointments || updatedAppointments.length === 0) {
      await rollback();
      return { ok: false, error: "預約狀態已變更，請重新整理後再試。" };
    }
  }

  revalidatePath("/admin/calendar");
  revalidatePath("/admin/reports/daily");

  return { ok: true, checkoutId, date: todayInTaipei() };
}

export async function voidCheckoutAction(input: {
  checkoutId: string;
}): Promise<VoidCheckoutResult> {
  await requireAdminOrRedirect();

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return { ok: false, error: "尚未設定 Supabase 環境變數。" };
  }

  const shop = await getCurrentShopSettings();
  if (!shop) {
    return { ok: false, error: "找不到目前店家資料。" };
  }

  const checkoutId =
    typeof input.checkoutId === "string" ? input.checkoutId.trim() : "";
  if (!checkoutId) {
    return { ok: false, error: "缺少結帳編號。" };
  }

  const { data: checkout, error: checkoutError } = await supabase
    .from("checkouts")
    .select("id, status, appointment_id")
    .eq("id", checkoutId)
    .eq("shop_id", shop.id)
    .maybeSingle();

  if (checkoutError) {
    if (isMissingCheckoutTable(checkoutError)) {
      return {
        ok: false,
        error:
          "資料庫尚未套用結帳 migration，請先執行 supabase/migrations/20261221_0007_checkout.sql。",
      };
    }
    return { ok: false, error: "讀取結帳紀錄失敗，請稍後再試。" };
  }
  if (!checkout) {
    return { ok: false, error: "找不到這筆結帳紀錄。" };
  }
  if (checkout.status !== "completed") {
    return { ok: false, error: "只有已完成的結帳可以作廢。" };
  }

  const nowIso = new Date().toISOString();
  const { error: voidError } = await supabase
    .from("checkouts")
    .update({ status: "voided", updated_at: nowIso })
    .eq("id", checkout.id)
    .eq("shop_id", shop.id)
    .eq("status", "completed");

  if (voidError) {
    return { ok: false, error: "作廢結帳失敗，請稍後再試。" };
  }

  if (checkout.appointment_id) {
    const { error: appointmentError } = await supabase
      .from("appointments")
      .update({ status: "confirmed", updated_at: nowIso })
      .eq("id", checkout.appointment_id)
      .eq("shop_id", shop.id)
      .eq("status", "completed");

    if (appointmentError) {
      await supabase
        .from("checkouts")
        .update({ status: "completed", updated_at: nowIso })
        .eq("id", checkout.id)
        .eq("shop_id", shop.id);
      return { ok: false, error: "更新預約狀態失敗，請稍後再試。" };
    }
  }

  revalidatePath("/admin/calendar");
  revalidatePath("/admin/reports/daily");

  return { ok: true };
}
