import { connection } from "next/server";
import { requirePlatform } from "@/lib/platform-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { decryptSecret } from "@/lib/secret-crypto";
import { isLegacyLineEnvFallbackShop } from "@/lib/line-config";
import { buildShopWebhookUrl } from "@/lib/line-webhook";
import { getShopWebhookStatus } from "@/lib/line-webhook-setup";
import type { PlatformShopWebhookStatus } from "@/lib/platform-types";
import PlatformOnboardingForm from "./onboarding-form";
import PlatformShopCard from "./shop-card";
import styles from "../platform.module.css";

export const instant = false;

type ShopRow = {
  id: string;
  name: string;
  line_oa_id: string | null;
  line_liff_id_enc?: string | null;
  owner_email: string | null;
  contact_email?: string | null;
  owner_line_user_id?: string | null;
  owner_line_name?: string | null;
  setup_completed: boolean | null;
  onboarding_status: string | null;
  is_active: boolean | null;
  created_at: string | null;
  updated_at?: string | null;
  line_messaging_token_enc?: string | null;
};

type AdminRow = {
  shop_id: string;
  line_user_id: string;
  display_name: string | null;
  email: string | null;
  role: string | null;
  last_login_at: string | null;
  created_at: string | null;
};

type KeyRow = {
  shop_id: string;
  status: string;
  expires_at: string | null;
  created_at: string | null;
};

function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("zh-TW", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

function resolveLiffId(shop: ShopRow): string {
  const decrypted = decryptSecret(shop.line_liff_id_enc);
  if (decrypted?.trim()) return decrypted.trim();
  // 只有舊單店店家才顯示全站 fallback；其他店家沒有自己的 LIFF 就顯示未設定。
  return isLegacyLineEnvFallbackShop(shop.id)
    ? process.env.NEXT_PUBLIC_LIFF_ID?.trim() || "—"
    : "—";
}

function buildBoundInfo(
  shop: ShopRow,
  admin: AdminRow | undefined,
): { bound: boolean; text: string } {
  if (admin) {
    const name = admin.display_name?.trim() || "LINE 管理員";
    const email = admin.email?.trim() ? `（${admin.email.trim()}）` : "";
    return {
      bound: true,
      text: `已綁定：${name}${email}・${formatDateTime(admin.created_at)}`,
    };
  }
  if (shop.owner_line_name?.trim() || shop.owner_line_user_id?.trim()) {
    const name = shop.owner_line_name?.trim() || "LINE 管理員";
    return {
      bound: true,
      text: `已綁定：${name}・${formatDateTime(shop.updated_at ?? shop.created_at)}`,
    };
  }
  return {
    bound: false,
    text: `已綁定：尚未綁定 LINE 管理員（LINE OA ${shop.line_oa_id || "—"}）`,
  };
}

export default async function PlatformDashboardPage() {
  await connection();
  await requirePlatform();
  const supabase = getSupabaseAdmin();

  let shops: ShopRow[] = [];
  let keysByShop = new Map<string, KeyRow>();
  let adminsByShop = new Map<string, AdminRow>();
  let loadError: string | null = null;

  if (!supabase) {
    loadError = "尚未設定 Supabase 環境變數。";
  } else {
    const { data, error } = await supabase
      .from("shops")
      .select(
        "id, name, line_oa_id, line_liff_id_enc, owner_email, contact_email, owner_line_user_id, owner_line_name, setup_completed, onboarding_status, is_active, created_at, updated_at, line_messaging_token_enc",
      )
      .order("created_at", { ascending: false });
    if (error) {
      const message = error.message ?? "";
      loadError =
        error.code === "42703" ||
        error.code === "PGRST204" ||
        /column .* does not exist|schema cache/i.test(message)
          ? "資料庫尚未套用平台開通 migration（20261229_0031_platform_onboarding.sql）。"
          : "讀取店家清單失敗，請稍後再試。";
    } else {
      shops = (data ?? []) as ShopRow[];
    }

    if (shops.length > 0) {
      const [keysResult, adminsResult] = await Promise.all([
        supabase
          .from("shop_activation_keys")
          .select("shop_id, status, expires_at, created_at")
          .order("created_at", { ascending: false }),
        supabase
          .from("shop_admins")
          .select(
            "shop_id, line_user_id, display_name, email, role, last_login_at, created_at",
          )
          .order("created_at", { ascending: false }),
      ]);
      const keyMap = new Map<string, KeyRow>();
      for (const row of (keysResult.data ?? []) as KeyRow[]) {
        if (!keyMap.has(row.shop_id)) keyMap.set(row.shop_id, row);
      }
      keysByShop = keyMap;

      const adminMap = new Map<string, AdminRow>();
      for (const row of (adminsResult.data ?? []) as AdminRow[]) {
        const existing = adminMap.get(row.shop_id);
        // 優先顯示 owner，其次顯示最新建立的綁定
        if (!existing || (existing.role !== "owner" && row.role === "owner")) {
          adminMap.set(row.shop_id, row);
        }
      }
      adminsByShop = adminMap;
    }
  }

  // 平台卡片即時查詢各店在 LINE 端的 Webhook 狀態（URL 是否一致、Use webhook 是否啟用）
  const webhookByShop = new Map<string, PlatformShopWebhookStatus>();
  await Promise.all(
    shops.map(async (shop) => {
      const status = await getShopWebhookStatus(
        shop.id,
        shop.line_messaging_token_enc,
      );
      webhookByShop.set(shop.id, status);
    }),
  );

  const nowMs = new Date().getTime();
  const boundByShop = new Map<string, boolean>();
  for (const shop of shops) {
    const admin = adminsByShop.get(shop.id);
    const bound = Boolean(
      admin || shop.owner_line_user_id?.trim() || shop.owner_line_name?.trim(),
    );
    boundByShop.set(shop.id, bound);
  }
  const pendingCount = shops.filter((shop) => !boundByShop.get(shop.id)).length;

  return (
    <div className={styles.main}>
      {loadError && (
        <p className={styles.error} role="alert">
          {loadError}
        </p>
      )}

      <PlatformOnboardingForm
        shopCount={shops.length}
        pendingCount={pendingCount}
      />

      <section
        className={styles.shopList}
        aria-label="已開通帳號清單"
        style={{ marginTop: 0 }}
      >
        {shops.length === 0 ? (
          <p className={styles.emptyState}>尚未有已開通帳號，請按「+ 開通新用戶」。</p>
        ) : (
          shops.map((shop) => {
            const key = keysByShop.get(shop.id);
            const pending = shop.setup_completed === false;
            const keyExpired =
              key?.expires_at ? new Date(key.expires_at).getTime() <= nowMs : false;
            const keyLabel = key
              ? key.status === "used"
                ? "已使用"
                : key.status === "revoked"
                  ? "已作廢"
                  : keyExpired
                    ? "已過期"
                    : "待使用"
              : null;
            const bound = buildBoundInfo(shop, adminsByShop.get(shop.id));
            const liffId = resolveLiffId(shop);
            return (
              <PlatformShopCard
                key={shop.id}
                shop={{
                  id: shop.id,
                  name: shop.name,
                  liffId,
                  canRebindOwner: liffId !== "—",
                  recipientEmail: shop.owner_email || shop.contact_email || "",
                  createdAtLabel: formatDateTime(shop.created_at),
                  pending,
                  isActive: shop.is_active === true,
                  keyLabel,
                  bound: bound.bound,
                  boundInfo: bound.text,
                  lineOaId: shop.line_oa_id,
                  webhookStatus: webhookByShop.get(shop.id) ?? {
                    state: "error",
                    endpoint: null,
                    expectedUrl: buildShopWebhookUrl(shop.id),
                    active: false,
                    reason: "無法取得 Webhook 狀態，請重新整理後再試。",
                  },
                }}
              />
            );
          })
        )}
      </section>
    </div>
  );
}
