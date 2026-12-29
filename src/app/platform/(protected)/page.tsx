import { connection } from "next/server";
import { requirePlatform } from "@/lib/platform-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import PlatformOnboardingForm from "./onboarding-form";
import styles from "../platform.module.css";

export const instant = false;

type ShopRow = {
  id: string;
  name: string;
  line_oa_id: string | null;
  owner_email: string | null;
  contact_email?: string | null;
  setup_completed: boolean | null;
  onboarding_status: string | null;
  is_active: boolean | null;
  created_at: string | null;
  line_messaging_token_enc?: string | null;
};

type KeyRow = {
  shop_id: string;
  status: string;
  expires_at: string | null;
  created_at: string | null;
};

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("zh-TW", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export default async function PlatformDashboardPage() {
  await connection();
  await requirePlatform();
  const supabase = getSupabaseAdmin();

  let shops: ShopRow[] = [];
  let keysByShop = new Map<string, KeyRow>();
  let loadError: string | null = null;

  if (!supabase) {
    loadError = "尚未設定 Supabase 環境變數。";
  } else {
    const { data, error } = await supabase
      .from("shops")
      .select(
        "id, name, line_oa_id, owner_email, contact_email, setup_completed, onboarding_status, is_active, created_at, line_messaging_token_enc",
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
      const { data: keyRows } = await supabase
        .from("shop_activation_keys")
        .select("shop_id, status, expires_at, created_at")
        .order("created_at", { ascending: false });
      const map = new Map<string, KeyRow>();
      for (const row of (keyRows ?? []) as KeyRow[]) {
        if (!map.has(row.shop_id)) map.set(row.shop_id, row);
      }
      keysByShop = map;
    }
  }

  const nowMs = new Date().getTime();
  const pendingCount = shops.filter((s) => s.setup_completed === false).length;
  const issuedKeyCount = [...keysByShop.values()].filter(
    (k) =>
      k.status === "issued" &&
      (!k.expires_at || new Date(k.expires_at).getTime() > nowMs),
  ).length;

  return (
    <div className={styles.main}>
      <div className={styles.pageTitleRow}>
        <p className={`${styles.pageKicker} ${styles.serif}`}>PLATFORM ONBOARDING</p>
        <h1 className={`${styles.pageTitle} ${styles.serif}`}>平台開通管理</h1>
        <p className={styles.pageDesc}>
          平台最高管理員專用，與單店後台分開登入、不混切換。建立店家時輸入的 LINE
          憑證會加密入庫，只寄一次性金鑰與登入連結。
        </p>
      </div>

      {loadError && (
        <p className={styles.error} role="alert">
          {loadError}
        </p>
      )}

      <div className={styles.statsGrid}>
        <div className={styles.statCard}>
          <p className={styles.statLabel}>店家總數</p>
          <p className={styles.statValue}>{shops.length}</p>
        </div>
        <div className={styles.statCard}>
          <p className={styles.statLabel}>待填店家資料</p>
          <p className={styles.statValue}>{pendingCount}</p>
        </div>
        <div className={styles.statCard}>
          <p className={styles.statLabel}>有效一次性金鑰</p>
          <p className={styles.statValue}>{issuedKeyCount}</p>
        </div>
      </div>

      <PlatformOnboardingForm />

      <section aria-labelledby="platform-shops-title">
        <div className={styles.listHeader}>
          <div>
            <h2 id="platform-shops-title" className={`${styles.sectionTitle} ${styles.serif}`}>
              店家與後台
            </h2>
            <p className={styles.sectionHint}>
              平台最高管理員進入別店後台預設為唯讀，需在後台橫幅按「啟用編輯」才能修改；店家自己的管理員可直接編輯。
            </p>
          </div>
        </div>

        <div className={styles.shopList} style={{ marginTop: 12 }}>
          {shops.length === 0 ? (
            <p className={styles.emptyState}>尚未有店家資料。</p>
          ) : (
            shops.map((shop) => {
              const key = keysByShop.get(shop.id);
              const pending = shop.setup_completed === false;
              const keyExpired =
                key?.expires_at ? new Date(key.expires_at).getTime() <= nowMs : false;
              return (
                <article key={shop.id} className={styles.shopCard}>
                  <div className={styles.shopTop}>
                    <div>
                      <h3 className={`${styles.shopName} ${styles.serif}`}>
                        {shop.name}
                      </h3>
                      <div className={styles.shopMeta}>
                        <span>LINE OA：{shop.line_oa_id || "—"}</span>
                        <span>
                          收件信箱：{shop.owner_email || shop.contact_email || "—"}
                        </span>
                        <span>建立：{formatDate(shop.created_at)}</span>
                        <span>
                          LINE 憑證：{shop.line_messaging_token_enc ? "已加密入庫" : "未設定"}
                        </span>
                      </div>
                    </div>
                    <div className={styles.badges}>
                      <span
                        className={`${styles.badge} ${
                          pending ? styles.badgePending : styles.badgeActive
                        }`}
                      >
                        {pending ? "待填店家資料" : "已開通"}
                      </span>
                      <span className={styles.badge}>
                        {shop.is_active ? "前台啟用" : "前台未啟用"}
                      </span>
                      {key && (
                        <span className={styles.badge}>
                          金鑰：
                          {key.status === "used"
                            ? "已使用"
                            : key.status === "revoked"
                              ? "已作廢"
                              : keyExpired
                                ? "已過期"
                                : "待使用"}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className={styles.shopActions}>
                    <form action="/api/platform/admin-view/enter" method="post">
                      <input type="hidden" name="shopId" value={shop.id} />
                      <button type="submit" className={styles.enterButton}>
                        進入後台（預設唯讀）
                      </button>
                    </form>
                    <a
                      href={`/platform/shops/${shop.id}/line`}
                      className={styles.secondaryButton}
                    >
                      LINE 連線
                    </a>
                  </div>
                </article>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}
