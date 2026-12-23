"use client";

import {
  useActionState,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import {
  resolveHeaderBanner,
  type HeaderBackgroundSource,
} from "@/lib/header-background";
import {
  buildBuiltinLogoCode,
  getBuiltinLogoByCode,
  normalizeLogoState,
  parseBuiltinLogoCode,
  resolveLogoPalette,
  resolveShopLogoUrl,
} from "@/lib/shop-logo";
import type { ShopSettings } from "@/lib/shop-settings";
import {
  PRODUCT_MODE_HINTS,
  PRODUCT_MODE_LABELS,
  PRODUCT_MODE_OPTIONS,
  type ProductMode,
} from "@/lib/products";
import {
  RICH_MENU_HEIGHT,
  RICH_MENU_MAX_BYTES,
  RICH_MENU_WIDTH,
} from "@/lib/line-rich-menu";
import {
  DEFAULT_THEME,
  THEME_PRESETS,
  type ThemeColors,
} from "@/lib/theme";
import { updateShopSettingsAction } from "./actions";
import BusyButton from "@/components/busy-button";
import HeaderBackgroundField from "../header-background-field";
import ShopLogoField from "../shop-logo-field";
import styles from "./settings.module.css";

const WEEKDAYS = [
  { value: 0, label: "日" },
  { value: 1, label: "一" },
  { value: 2, label: "二" },
  { value: 3, label: "三" },
  { value: 4, label: "四" },
  { value: 5, label: "五" },
  { value: 6, label: "六" },
];

type SectionId =
  | "settings-basic"
  | "settings-products"
  | "settings-appearance"
  | "settings-hours"
  | "settings-peak"
  | "settings-waitlist-deposit"
  | "settings-topup"
  | "settings-notifications"
  | "settings-line"
  | "settings-preview";

const QUICK_SECTIONS: { id: SectionId; label: string }[] = [
  { id: "settings-basic", label: "基本資料" },
  { id: "settings-products", label: "商品" },
  { id: "settings-appearance", label: "外觀" },
  { id: "settings-hours", label: "營業" },
  { id: "settings-peak", label: "旺季" },
  { id: "settings-waitlist-deposit", label: "候補與訂金" },
  { id: "settings-topup", label: "儲值方案" },
  { id: "settings-notifications", label: "通知" },
  { id: "settings-line", label: "LINE 連線" },
  { id: "settings-preview", label: "預覽" },
];

type AppearanceRow = "theme" | "logo" | "headerBg";

function sameColors(a: ThemeColors, b: ThemeColors): boolean {
  return (
    a.primary.toLowerCase() === b.primary.toLowerCase() &&
    a.secondary.toLowerCase() === b.secondary.toLowerCase() &&
    a.background.toLowerCase() === b.background.toLowerCase() &&
    a.categoryColors.every(
      (color, index) =>
        color.toLowerCase() === (b.categoryColors[index] ?? "").toLowerCase(),
    )
  );
}

function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg
      className={open ? styles.chevronOpen : styles.chevron}
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}

type LineConnectionInitial = {
  oaId: string;
  tokenMask: string;
  configured: boolean;
  migrationMissing: boolean;
};

export default function SettingsForm({
  initial,
  lineConnection,
  savedNotice = null,
}: {
  initial: ShopSettings;
  lineConnection: LineConnectionInitial;
  savedNotice?: string | null;
}) {
  const [state, formAction, pending] = useActionState(
    updateShopSettingsAction,
    {},
  );

  const [dirty, setDirty] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(savedNotice);
  const markDirty = () => {
    setDirty(true);
    setSaveFeedback(null);
  };

  const handleRichMenuFileChange = async (
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    const input = event.currentTarget;
    const file = input.files?.[0] ?? null;
    setRichMenuResult(null);
    if (!file) {
      setRichMenuFile(null);
      return;
    }
    if (file.size > RICH_MENU_MAX_BYTES) {
      input.value = "";
      setRichMenuFile(null);
      setRichMenuResult({
        ok: false,
        message: "圖片檔案超過 1MB 上限，請壓縮後再上傳。",
      });
      return;
    }
    if (!/^image\/(jpeg|jpg|png)$/i.test(file.type)) {
      input.value = "";
      setRichMenuFile(null);
      setRichMenuResult({
        ok: false,
        message: "圖片格式僅支援 JPG 或 PNG。",
      });
      return;
    }
    try {
      const dimensions = await new Promise<{ width: number; height: number }>(
        (resolve, reject) => {
          const url = URL.createObjectURL(file);
          const image = new Image();
          image.onload = () => {
            const result = {
              width: image.naturalWidth,
              height: image.naturalHeight,
            };
            URL.revokeObjectURL(url);
            resolve(result);
          };
          image.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error("decode_failed"));
          };
          image.src = url;
        },
      );
      if (
        dimensions.width !== RICH_MENU_WIDTH ||
        dimensions.height !== RICH_MENU_HEIGHT
      ) {
        input.value = "";
        setRichMenuFile(null);
        setRichMenuResult({
          ok: false,
          message: `圖片尺寸需為 ${RICH_MENU_WIDTH}×${RICH_MENU_HEIGHT}（目前 ${dimensions.width}×${dimensions.height}）。`,
        });
        return;
      }
    } catch {
      input.value = "";
      setRichMenuFile(null);
      setRichMenuResult({
        ok: false,
        message: "無法讀取圖片尺寸，請確認檔案為有效的 JPG 或 PNG。",
      });
      return;
    }
    setRichMenuFile(file);
    setRichMenuPreview(URL.createObjectURL(file));
  };

  const handleRichMenuUpload = async () => {
    if (richMenuUploading) return;
    if (!lineConnection.configured || !lineConnection.oaId.trim()) {
      setRichMenuResult({
        ok: false,
        message:
          "請先填寫官方帳號 ID 與 Messaging API Access Token，並儲存設定後再上傳圖文選單。",
      });
      return;
    }
    if (!richMenuFile) {
      setRichMenuResult({
        ok: false,
        message:
          "請先選擇要上傳的圖文選單圖片（JPG／PNG、2500×1686、≤1MB）。",
      });
      return;
    }
    setRichMenuUploading(true);
    setRichMenuResult(null);
    try {
      const formData = new FormData();
      formData.append("image", richMenuFile);
      const response = await fetch("/api/admin/line-connection/rich-menu", {
        method: "POST",
        body: formData,
      });
      const data = (await response.json().catch(() => null)) as
        | { ok: true; richMenuId: string; uploadedAt: string }
        | { ok: false; error?: string }
        | null;
      if (!response.ok || !data || !data.ok) {
        setRichMenuResult({
          ok: false,
          message:
            data && "error" in data && data.error
              ? data.error
              : "上傳圖文選單失敗，請稍後再試。",
        });
        return;
      }
      const uploadedAt = new Date(data.uploadedAt);
      const timeText = Number.isNaN(uploadedAt.getTime())
        ? data.uploadedAt
        : uploadedAt.toLocaleString("zh-TW", {
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hour12: false,
          });
      setRichMenuResult({
        ok: true,
        message: `圖文選單上傳成功｜richMenuId：${data.richMenuId}｜時間：${timeText}`,
      });
    } catch {
      setRichMenuResult({
        ok: false,
        message: "上傳圖文選單失敗，請檢查網路後再試。",
      });
    } finally {
      setRichMenuUploading(false);
    }
  };

  const handleLineTest = async () => {
    if (lineTestPending) return;
    setLineTestPending(true);
    setLineTestResult(null);
    try {
      const response = await fetch("/api/admin/line-connection/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: lineToken }),
      });
      const data = (await response.json().catch(() => null)) as
        | { ok: true; displayName: string; basicId?: string }
        | { ok: false; error?: string }
        | null;
      if (!response.ok || !data || !data.ok) {
        setLineTestResult({
          ok: false,
          message:
            data && "error" in data && data.error
              ? data.error
              : "測試連線失敗，請稍後再試。",
        });
        return;
      }
      const basicId = data.basicId ? `（${data.basicId}）` : "";
      setLineTestResult({
        ok: true,
        message: `測試連線成功：${data.displayName}${basicId}`,
      });
    } catch {
      setLineTestResult({
        ok: false,
        message: "測試連線失敗，請檢查網路後再試。",
      });
    } finally {
      setLineTestPending(false);
    }
  };

  const [name, setName] = useState(initial.name);
  const [nameEn, setNameEn] = useState(initial.nameEn);
  const [primary, setPrimary] = useState(initial.themeColor);
  const [secondary, setSecondary] = useState(initial.accentColor);
  const [background, setBackground] = useState(initial.backgroundColor);
  const [categoryColors, setCategoryColors] = useState<string[]>(
    initial.categoryColors.length === 5
      ? initial.categoryColors
      : DEFAULT_THEME.categoryColors,
  );
  const [productMode, setProductMode] = useState<ProductMode>(
    initial.productMode,
  );
  const [productWallEnabled, setProductWallEnabled] = useState(
    initial.productWallEnabled,
  );
  const [closedWeekdays, setClosedWeekdays] = useState<number[]>(
    initial.closedWeekdays,
  );
  const [topupPlans, setTopupPlans] = useState<
    { amount: string; bonus: string }[]
  >(() =>
    initial.topupPlans.map((plan) => ({
      amount: String(plan.amount),
      bonus: String(plan.bonus),
    })),
  );
  const [notificationConfirm, setNotificationConfirm] = useState(
    initial.notificationConfirm,
  );
  const [notificationReminder, setNotificationReminder] = useState(
    initial.notificationReminder,
  );
  const [notificationAftercare, setNotificationAftercare] = useState(
    initial.notificationAftercare,
  );
  const [notificationEntitlementExpiry, setNotificationEntitlementExpiry] =
    useState(initial.notificationEntitlementExpiry);
  const [peakMode, setPeakMode] = useState(initial.peakMode);
  const [peakWaiveMembers, setPeakWaiveMembers] = useState(
    initial.peakDepositWaiveMembers,
  );
  const [peakAllowStoredValue, setPeakAllowStoredValue] = useState(
    initial.peakAllowStoredValue,
  );
  const [peakAllowDepositHold, setPeakAllowDepositHold] = useState(
    initial.peakAllowDepositHold,
  );
  const [peakAllowCourseVoucher, setPeakAllowCourseVoucher] = useState(
    initial.peakAllowCourseVoucher,
  );
  const [waitlistClaimHours, setWaitlistClaimHours] = useState(
    String(initial.waitlistClaimHours),
  );
  const [waitlistLineAutoApprove, setWaitlistLineAutoApprove] = useState(
    initial.waitlistLineAutoApprove,
  );
  const [peakDepositAmount, setPeakDepositAmount] = useState(
    String(initial.peakDepositAmount),
  );
  const [headerBgEnabled, setHeaderBgEnabled] = useState(
    initial.headerBgEnabled,
  );
  const [headerBgSource, setHeaderBgSource] = useState<HeaderBackgroundSource>(
    initial.headerBgSource,
  );
  const [headerBgImageUrl, setHeaderBgImageUrl] = useState(
    initial.headerBgImageUrl,
  );
  const [logoState, setLogoState] = useState(() =>
    normalizeLogoState({
      source: initial.logoSource,
      customUrl: initial.logoUrl,
      builtinCode: initial.logoBuiltin,
    }),
  );

  const [activeSection, setActiveSection] =
    useState<SectionId>("settings-basic");
  const [openAppearance, setOpenAppearance] = useState<AppearanceRow | null>(
    null,
  );
  const [openWaitlistDeposit, setOpenWaitlistDeposit] = useState(false);
  const [openTopup, setOpenTopup] = useState(false);
  const [openNotifications, setOpenNotifications] = useState(false);
  const [openPreview, setOpenPreview] = useState(false);
  const [lineOaId, setLineOaId] = useState(lineConnection.oaId);
  const [lineToken, setLineToken] = useState("");
  const [lineTestPending, setLineTestPending] = useState(false);
  const [lineTestResult, setLineTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [richMenuFile, setRichMenuFile] = useState<File | null>(null);
  const [richMenuPreview, setRichMenuPreview] = useState<string | null>(null);
  const [richMenuUploading, setRichMenuUploading] = useState(false);
  const [richMenuResult, setRichMenuResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const quickNavRef = useRef<HTMLElement | null>(null);
  const scrollLockRef = useRef<number | null>(null);

  useEffect(() => {
    if (!richMenuPreview) return;
    return () => {
      URL.revokeObjectURL(richMenuPreview);
    };
  }, [richMenuPreview]);

  useEffect(() => {
    let ticking = false;
    const updateActive = () => {
      ticking = false;
      if (scrollLockRef.current !== null) return;
      const navHeight =
        quickNavRef.current?.getBoundingClientRect().height ?? 0;
      const anchorY = navHeight + 28;
      let current: SectionId = QUICK_SECTIONS[0].id;
      for (const section of QUICK_SECTIONS) {
        const el = document.getElementById(section.id);
        if (!el) continue;
        if (el.getBoundingClientRect().top <= anchorY) {
          current = section.id;
        }
      }
      const atBottom =
        window.innerHeight + window.scrollY >=
        document.documentElement.scrollHeight - 4;
      if (atBottom) {
        current = QUICK_SECTIONS[QUICK_SECTIONS.length - 1].id;
      }
      setActiveSection((prev) => (prev === current ? prev : current));
    };
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(updateActive);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    updateActive();
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (scrollLockRef.current !== null) {
        window.clearTimeout(scrollLockRef.current);
      }
    };
  }, []);

  const jumpToSection = (id: SectionId) => {
    const el = document.getElementById(id);
    if (!el) return;
    setActiveSection(id);
    if (scrollLockRef.current !== null) {
      window.clearTimeout(scrollLockRef.current);
    }
    scrollLockRef.current = window.setTimeout(() => {
      scrollLockRef.current = null;
    }, 700);
    const navHeight = quickNavRef.current?.getBoundingClientRect().height ?? 0;
    const top = el.getBoundingClientRect().top + window.scrollY - navHeight - 8;
    window.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
  };

  const updateTopupPlan = (
    index: number,
    field: "amount" | "bonus",
    value: string,
  ) => {
    markDirty();
    const cleaned = value.replace(/\D/g, "").slice(0, 9);
    setTopupPlans((current) =>
      current.map((plan, i) =>
        i === index ? { ...plan, [field]: cleaned } : plan,
      ),
    );
  };

  const currentColors: ThemeColors = {
    primary,
    secondary,
    background,
    categoryColors,
  };
  const activeHeaderBanner = resolveHeaderBanner(currentColors);
  const activeLogoPalette = resolveLogoPalette(currentColors);
  const logoPreviewUrl = resolveShopLogoUrl(logoState);
  const previousThemePaletteRef = useRef(activeLogoPalette);

  // 換主題配色時，內建 Logo 自動跟到新配色的同圖案版本；上傳的 Logo 不動
  useEffect(() => {
    if (previousThemePaletteRef.current === activeLogoPalette) return;
    previousThemePaletteRef.current = activeLogoPalette;
    setLogoState((prev) => {
      if (prev.source !== "builtin") return prev;
      const parsed = parseBuiltinLogoCode(prev.builtinCode);
      if (!parsed) return prev;
      return {
        ...prev,
        builtinCode: buildBuiltinLogoCode(activeLogoPalette, parsed.pattern),
      };
    });
  }, [activeLogoPalette]);

  const applyPreset = (presetColors: ThemeColors) => {
    markDirty();
    setPrimary(presetColors.primary);
    setSecondary(presetColors.secondary);
    setBackground(presetColors.background);
    setCategoryColors([...presetColors.categoryColors]);
  };

  const toggleWeekday = (day: number) => {
    markDirty();
    setClosedWeekdays((prev) =>
      prev.includes(day)
        ? prev.filter((value) => value !== day)
        : [...prev, day].sort((a, b) => a - b),
    );
  };

  const setCategoryColorAt = (index: number, value: string) => {
    markDirty();
    setCategoryColors((prev) =>
      prev.map((color, i) => (i === index ? value : color)),
    );
  };

  const handleLogoSelectCustom = (url: string) => {
    markDirty();
    setLogoState({ source: "custom", customUrl: url, builtinCode: "" });
  };
  const handleLogoSelectBuiltin = (code: string) => {
    markDirty();
    setLogoState({ source: "builtin", customUrl: "", builtinCode: code });
  };
  const handleLogoRemove = () => {
    markDirty();
    setLogoState({ source: "none", customUrl: "", builtinCode: "" });
  };
  const handleHeaderImageChange = (url: string) => {
    markDirty();
    setHeaderBgImageUrl(url);
  };

  const activePreset = THEME_PRESETS.find((preset) =>
    sameColors(currentColors, preset.colors),
  );
  const themeSummary = activePreset?.label ?? "自訂配色";
  const selectedBuiltinLogo =
    logoState.source === "builtin"
      ? getBuiltinLogoByCode(logoState.builtinCode)
      : null;
  const logoSummary =
    logoState.source === "custom"
      ? "自己上傳"
      : logoState.source === "builtin" && selectedBuiltinLogo
        ? `內建・${selectedBuiltinLogo.patternLabel}`
        : "未設定（店名首字）";
  const headerBgSummary =
    !headerBgEnabled || headerBgSource === "off"
      ? "已關閉"
      : headerBgSource === "custom"
        ? headerBgImageUrl
          ? "自己上傳"
          : "尚未上傳"
        : "內建・跟隨配色";
  const waitlistDepositSummary = `候補鎖定 ${waitlistClaimHours || "—"} 小時・訂金 NT$${peakDepositAmount || "—"}`;
  const topupSummary = topupPlans
    .map((plan) => `${plan.amount || "—"}送${plan.bonus || "—"}`)
    .join("・");
  const enabledNotificationCount = [
    notificationConfirm,
    notificationReminder,
    notificationAftercare,
    notificationEntitlementExpiry,
  ].filter(Boolean).length;

  const previewSoft = `${secondary}2e`;
  const previewLine = `${secondary}88`;
  const previewInkSoft = `${primary}b0`;

  return (
    <form
      action={formAction}
      className={styles.form}
      onChange={markDirty}
      onInput={markDirty}
    >
      <input type="hidden" name="theme_color" value={primary} />
      <input type="hidden" name="accent_color" value={secondary} />
      <input type="hidden" name="background_color" value={background} />
      <input type="hidden" name="header_bg_enabled" value="false" />
      <input
        type="hidden"
        name="category_colors"
        value={JSON.stringify(categoryColors)}
      />
      <input
        type="hidden"
        name="topup_plans"
        value={JSON.stringify(
          topupPlans.map((plan) => ({
            amount: Number(plan.amount),
            bonus: Number(plan.bonus),
          })),
        )}
      />

      <nav
        ref={quickNavRef}
        className={styles.quickNav}
        aria-label="店家設定區塊快速跳轉"
      >
        <div className={styles.quickNavScroll}>
          {QUICK_SECTIONS.map((section) => {
            const active = activeSection === section.id;
            return (
              <button
                key={section.id}
                type="button"
                aria-current={active ? "true" : undefined}
                onClick={() => jumpToSection(section.id)}
                className={
                  active ? styles.quickNavChipActive : styles.quickNavChip
                }
              >
                {section.label}
              </button>
            );
          })}
        </div>
      </nav>

      <section id="settings-basic" className={styles.card}>
        <h2 className={styles.sectionTitle}>基本資料</h2>
        <div className={styles.fieldGroup}>
          <div className={styles.fieldPair}>
            <label className={styles.field}>
              <span>店名</span>
              <input
                name="name"
                value={name}
                onChange={(event) => {
                  markDirty();
                  setName(event.target.value);
                }}
                className={styles.input}
                required
                maxLength={80}
                placeholder="例如：帑娜美學"
              />
            </label>
            <label className={styles.field}>
              <span>英文副標</span>
              <input
                name="name_en"
                value={nameEn}
                onChange={(event) => {
                  markDirty();
                  setNameEn(event.target.value);
                }}
                className={styles.input}
                maxLength={80}
                placeholder="例如：NUNA STUDIO（可留空）"
              />
            </label>
          </div>

          <div className={styles.fieldPair}>
            <label className={styles.field}>
              <span>電話</span>
              <input
                name="phone"
                type="tel"
                defaultValue={initial.phone}
                className={styles.input}
                maxLength={40}
                placeholder="可留空"
              />
            </label>
            <label className={styles.field}>
              <span>久未回店天數</span>
              <input
                name="return_visit_days"
                type="number"
                min={1}
                max={365}
                step={1}
                required
                defaultValue={initial.returnVisitDays}
                className={styles.input}
              />
            </label>
          </div>

          <label className={styles.field}>
            <span>地址</span>
            <input
              name="address"
              defaultValue={initial.address}
              className={styles.input}
              maxLength={200}
              placeholder="可留空"
            />
          </label>

          <label className={styles.field}>
            <span>聯絡 Email（信件回覆地址）</span>
            <input
              name="contact_email"
              type="email"
              defaultValue={initial.contactEmail}
              className={styles.input}
              maxLength={200}
              placeholder="例如：hello@nuna.tw（可留空，不設 Reply-To）"
            />
          </label>
        </div>
      </section>

      <section id="settings-products" className={styles.card}>
        <h2 className={styles.sectionTitle}>商品設定</h2>
        <p className={styles.sectionHintTight}>
          設定商品模式與客人首頁是否陳列商品；商品照片、售價與庫存請到「商品管理」維護。
        </p>
        <div className={styles.fieldGroup}>
          <div className={styles.productModeGrid} role="radiogroup" aria-label="商品模式">
            {PRODUCT_MODE_OPTIONS.map((mode) => {
              const active = productMode === mode;
              return (
                <label
                  key={mode}
                  className={
                    active
                      ? `${styles.productModeOption} ${styles.productModeOptionActive}`
                      : styles.productModeOption
                  }
                >
                  <input
                    type="radio"
                    name="product_mode"
                    value={mode}
                    checked={active}
                    onChange={() => {
                      markDirty();
                      setProductMode(mode);
                    }}
                    className={styles.productModeRadio}
                  />
                  <span className={styles.productModeLabel}>
                    {PRODUCT_MODE_LABELS[mode]}
                  </span>
                  <span className={styles.productModeHint}>
                    {PRODUCT_MODE_HINTS[mode]}
                  </span>
                </label>
              );
            })}
          </div>
          <label className={styles.notificationRow}>
            <span className={styles.notificationText}>
              <span className={styles.notificationTitle}>首頁瀑布流顯示商品</span>
              <span className={styles.notificationHint}>
                開啟後約每 6–8 張作品／服務卡穿插 1 張商品卡；商品模式為關閉時不顯示。
              </span>
            </span>
            <span className={styles.switch}>
              <input type="hidden" name="product_wall_enabled" value="off" />
              <input
                type="checkbox"
                name="product_wall_enabled"
                value="on"
                checked={productWallEnabled}
                onChange={(event) => {
                  markDirty();
                  setProductWallEnabled(event.target.checked);
                }}
                aria-label="首頁瀑布流顯示商品"
              />
              <span className={styles.switchTrack} />
            </span>
          </label>
        </div>
      </section>

      <section id="settings-appearance" className={styles.card}>
        <div className={styles.cardHeaderRow}>
          <h2 className={styles.sectionTitleInline}>外觀</h2>
          <span className={styles.cardHint}>點列展開編輯</span>
        </div>

        <div className={styles.appearanceList}>
          <button
            type="button"
            className={styles.summaryRow}
            aria-expanded={openAppearance === "theme"}
            aria-controls="appearance-theme-panel"
            onClick={() =>
              setOpenAppearance((current) =>
                current === "theme" ? null : "theme",
              )
            }
          >
            <span className={styles.summaryLabel}>主題配色</span>
            <span className={styles.summaryValue}>
              <span className={styles.summarySwatches} aria-hidden="true">
                <span
                  className={styles.summarySwatch}
                  style={{ background: primary }}
                />
                <span
                  className={styles.summarySwatch}
                  style={{ background: secondary }}
                />
                <span
                  className={`${styles.summarySwatch} ${styles.summarySwatchBorder}`}
                  style={{ background }}
                />
              </span>
              <span className={styles.summaryText}>{themeSummary}</span>
              <ChevronIcon open={openAppearance === "theme"} />
            </span>
          </button>
          <div
            id="appearance-theme-panel"
            className={styles.appearanceBody}
            hidden={openAppearance !== "theme"}
          >
            <div className={styles.fieldGroup}>
              <div className={styles.field}>
                <span>預設配色</span>
                <div className={styles.presetGrid}>
                  {THEME_PRESETS.map((preset) => {
                    const active = sameColors(currentColors, preset.colors);
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => applyPreset(preset.colors)}
                        className={
                          active ? styles.presetActive : styles.preset
                        }
                      >
                        <span className={styles.presetSwatches}>
                          <span
                            style={{ background: preset.colors.primary }}
                            aria-hidden="true"
                          />
                          <span
                            style={{ background: preset.colors.secondary }}
                            aria-hidden="true"
                          />
                          <span
                            style={{
                              background: preset.colors.background,
                              border: "1px solid var(--color-blush)",
                            }}
                            aria-hidden="true"
                          />
                        </span>
                        <span className={styles.presetLabel}>
                          {preset.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className={styles.colorGrid}>
                <label className={styles.colorField}>
                  <span>主色</span>
                  <span className={styles.colorControl}>
                    <input
                      type="color"
                      value={primary}
                      onChange={(event) => {
                        markDirty();
                        setPrimary(event.target.value);
                      }}
                      aria-label="主題主色"
                    />
                    <span className={styles.colorValue}>{primary}</span>
                  </span>
                </label>
                <label className={styles.colorField}>
                  <span>輔色</span>
                  <span className={styles.colorControl}>
                    <input
                      type="color"
                      value={secondary}
                      onChange={(event) => {
                        markDirty();
                        setSecondary(event.target.value);
                      }}
                      aria-label="主題輔色"
                    />
                    <span className={styles.colorValue}>{secondary}</span>
                  </span>
                </label>
                <label className={styles.colorField}>
                  <span>底色</span>
                  <span className={styles.colorControl}>
                    <input
                      type="color"
                      value={background}
                      onChange={(event) => {
                        markDirty();
                        setBackground(event.target.value);
                      }}
                      aria-label="主題底色"
                    />
                    <span className={styles.colorValue}>{background}</span>
                  </span>
                </label>
              </div>

              <div className={styles.field}>
                <span>分類色條（依序循環）</span>
                <div className={styles.categoryColorRow}>
                  {categoryColors.map((color, index) => (
                    <input
                      key={index}
                      type="color"
                      value={color}
                      onChange={(event) =>
                        setCategoryColorAt(index, event.target.value)
                      }
                      aria-label={`分類色條 ${index + 1}`}
                      className={styles.categoryColorInput}
                    />
                  ))}
                </div>
              </div>
            </div>
          </div>

          <button
            type="button"
            className={styles.summaryRow}
            aria-expanded={openAppearance === "logo"}
            aria-controls="appearance-logo-panel"
            onClick={() =>
              setOpenAppearance((current) =>
                current === "logo" ? null : "logo",
              )
            }
          >
            <span className={styles.summaryLabel}>Logo</span>
            <span className={styles.summaryValue}>
              <span className={styles.summaryText}>{logoSummary}</span>
              <ChevronIcon open={openAppearance === "logo"} />
            </span>
          </button>
          <div
            id="appearance-logo-panel"
            className={styles.appearanceBody}
            hidden={openAppearance !== "logo"}
          >
            <div className={styles.fieldGroup}>
              <ShopLogoField
                source={logoState.source}
                customUrl={logoState.customUrl}
                builtinCode={logoState.builtinCode}
                activePalette={activeLogoPalette}
                shopName={name}
                shopNameEn={nameEn}
                themePrimary={primary}
                themeBackground={background}
                onSelectCustom={handleLogoSelectCustom}
                onSelectBuiltin={handleLogoSelectBuiltin}
                onRemove={handleLogoRemove}
              />
              <label className={styles.field}>
                <span>Messenger 連結</span>
                <input
                  name="messenger_url"
                  type="url"
                  defaultValue={initial.messengerUrl}
                  className={styles.input}
                  placeholder="https://m.me/...（可留空）"
                />
              </label>
            </div>
          </div>

          <button
            type="button"
            className={styles.summaryRow}
            aria-expanded={openAppearance === "headerBg"}
            aria-controls="appearance-header-bg-panel"
            onClick={() =>
              setOpenAppearance((current) =>
                current === "headerBg" ? null : "headerBg",
              )
            }
          >
            <span className={styles.summaryLabel}>表頭背景</span>
            <span className={styles.summaryValue}>
              <span className={styles.summaryText}>{headerBgSummary}</span>
              <ChevronIcon open={openAppearance === "headerBg"} />
            </span>
          </button>
          <div
            id="appearance-header-bg-panel"
            className={styles.appearanceBody}
            hidden={openAppearance !== "headerBg"}
          >
            <p className={styles.sectionHintTight}>
              顯示在客人首頁 Logo 與店名那一條；分類膠囊區與瀑布流維持原本奶茶底不變。
            </p>

            <div className={styles.notificationList}>
              <label className={styles.notificationRow}>
                <span className={styles.notificationText}>
                  <span className={styles.notificationTitle}>
                    顯示表頭背景
                  </span>
                  <span className={styles.notificationHint}>
                    關閉後表頭回到純主題色底
                  </span>
                </span>
                <span className={styles.switch}>
                  <input
                    type="checkbox"
                    name="header_bg_enabled"
                    value="on"
                    checked={headerBgEnabled}
                    onChange={(event) => {
                      markDirty();
                      setHeaderBgEnabled(event.target.checked);
                    }}
                    aria-label="顯示表頭背景"
                  />
                  <span className={styles.switchTrack} />
                </span>
              </label>
            </div>

            <div className={styles.field}>
              <span>背景來源（三選一）</span>
              <div
                className={`${styles.headerSourceGrid} ${
                  !headerBgEnabled ? styles.headerSourceGridDisabled : ""
                }`}
              >
                {(
                  [
                    {
                      value: "builtin",
                      title: "內建背景",
                      hint: "依主題配色自動對應",
                    },
                    {
                      value: "custom",
                      title: "自己上傳",
                      hint: "4:1 橫圖，可裁切預覽",
                    },
                    {
                      value: "off",
                      title: "關閉",
                      hint: "使用純主題色底",
                    },
                  ] as {
                    value: HeaderBackgroundSource;
                    title: string;
                    hint: string;
                  }[]
                ).map((option) => {
                  const active = headerBgSource === option.value;
                  return (
                    <label
                      key={option.value}
                      className={
                        active ? styles.headerSourceActive : styles.headerSource
                      }
                    >
                      <input
                        type="radio"
                        name="header_bg_source"
                        value={option.value}
                        checked={active}
                        onChange={() => {
                          markDirty();
                          setHeaderBgSource(option.value);
                        }}
                        disabled={!headerBgEnabled}
                        className={styles.headerSourceRadio}
                      />
                      <span className={styles.headerSourceTitle}>
                        {option.title}
                      </span>
                      <span className={styles.headerSourceHint}>
                        {option.hint}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            {!headerBgEnabled && (
              <p className={styles.sectionHintTight}>
                表頭背景已關閉，首頁表頭使用純主題色底（開啟後可選擇來源）。
              </p>
            )}

            {headerBgEnabled && headerBgSource === "builtin" && (
              <div className={styles.headerPreviewBlock}>
                <p className={styles.headerPreviewNote}>
                  目前主題配色「{activeHeaderBanner.presetLabel}
                  」自動對應內建背景：{activeHeaderBanner.label}
                  （只儲存編號，不儲存圖片）
                </p>
                <div className={styles.headerPreview}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={activeHeaderBanner.src}
                    alt=""
                    className={styles.headerPreviewImage}
                  />
                  <span
                    className={styles.headerPreviewOverlay}
                    style={{ background: `${background}80` }}
                    aria-hidden="true"
                  />
                  <span className={styles.headerPreviewContent}>
                    <span
                      className={styles.headerPreviewLogo}
                      style={{
                        background: logoPreviewUrl ? "var(--surface)" : primary,
                      }}
                      aria-hidden="true"
                    >
                      {logoPreviewUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={logoPreviewUrl}
                          alt=""
                          className={styles.headerPreviewLogoImg}
                        />
                      ) : (
                        (name || "店").trim().slice(0, 1)
                      )}
                    </span>
                    <span className={styles.headerPreviewNames}>
                      <span
                        className={`${styles.headerPreviewName} ${styles.serif}`}
                        style={{ color: primary }}
                      >
                        {name || "店名"}
                      </span>
                      {nameEn && (
                        <span
                          className={styles.headerPreviewEn}
                          style={{ color: primary }}
                        >
                          {nameEn}
                        </span>
                      )}
                    </span>
                  </span>
                </div>
                <p className={styles.sectionHintTight}>
                  背景圖上會自動加上約 50%
                  主題底色遮罩與輕微模糊，確保店名與頭像清楚可讀；切換主題配色時內建背景會自動跟著更換。
                </p>
              </div>
            )}

            {headerBgEnabled && headerBgSource === "custom" && (
              <HeaderBackgroundField
                value={headerBgImageUrl}
                onChange={handleHeaderImageChange}
              />
            )}

            {headerBgEnabled && headerBgSource === "off" && (
              <p className={styles.sectionHintTight}>
                已選擇關閉背景，首頁表頭使用純主題色底。
              </p>
            )}
          </div>
        </div>
      </section>

      <section id="settings-hours" className={styles.card}>
        <h2 className={styles.sectionTitle}>營業資訊</h2>
        <div className={styles.fieldGroup}>
          <div className={styles.fieldPair}>
            <label className={styles.field}>
              <span>開始營業</span>
              <input
                name="open_time"
                type="time"
                defaultValue={initial.openTime}
                className={styles.input}
              />
            </label>
            <label className={styles.field}>
              <span>結束營業</span>
              <input
                name="close_time"
                type="time"
                defaultValue={initial.closeTime}
                className={styles.input}
              />
            </label>
          </div>

          <div className={styles.field}>
            <span>公休日</span>
            <div className={styles.weekdayChips}>
              {WEEKDAYS.map((day) => {
                const checked = closedWeekdays.includes(day.value);
                return (
                  <label
                    key={day.value}
                    className={checked ? styles.chipActive : styles.chip}
                  >
                    <input
                      type="checkbox"
                      name="closed_weekdays"
                      value={day.value}
                      checked={checked}
                      onChange={() => toggleWeekday(day.value)}
                      className={styles.hiddenCheckbox}
                    />
                    {day.label}
                  </label>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      <section id="settings-peak" className={styles.card}>
        <div className={styles.titleSwitchRow}>
          <h2 className={styles.sectionTitleInline}>旺季模式</h2>
          <label className={styles.switch}>
            <input
              type="checkbox"
              name="peak_mode"
              checked={peakMode}
              onChange={(event) => {
                markDirty();
                setPeakMode(event.target.checked);
              }}
              aria-label="啟用旺季模式"
            />
            <span className={styles.switchTrack} />
          </label>
        </div>
        <p className={styles.compactHint}>
          開啟後，旺季期間（含起訖日）線上預約需先付訂金；只影響旺季預約，非旺季不受影響。
        </p>

        <div className={styles.compactSwitchList}>
          <label className={styles.compactSwitchRow}>
            <span className={styles.compactSwitchLabel}>儲值會員免匯款</span>
            <span className={styles.switch}>
              <input
                type="checkbox"
                name="peak_deposit_waive_members"
                checked={peakWaiveMembers}
                onChange={(event) => {
                  markDirty();
                  setPeakWaiveMembers(event.target.checked);
                }}
                aria-label="儲值會員免匯款"
              />
              <span className={styles.switchTrack} />
            </span>
          </label>
          <label className={styles.compactSwitchRow}>
            <span className={styles.compactSwitchLabel}>
              旺季可用儲值金結帳
            </span>
            <span className={styles.switch}>
              <input type="hidden" name="peak_allow_stored_value" value="off" />
              <input
                type="checkbox"
                name="peak_allow_stored_value"
                value="on"
                checked={peakAllowStoredValue}
                onChange={(event) => {
                  markDirty();
                  setPeakAllowStoredValue(event.target.checked);
                }}
                aria-label="旺季可用儲值金結帳"
              />
              <span className={styles.switchTrack} />
            </span>
          </label>
          <label className={styles.compactSwitchRow}>
            <span className={styles.compactSwitchLabel}>
              旺季訂金可用儲值金圈存
            </span>
            <span className={styles.switch}>
              <input type="hidden" name="peak_allow_deposit_hold" value="off" />
              <input
                type="checkbox"
                name="peak_allow_deposit_hold"
                value="on"
                checked={peakAllowDepositHold}
                onChange={(event) => {
                  markDirty();
                  setPeakAllowDepositHold(event.target.checked);
                }}
                aria-label="旺季訂金可用儲值金圈存"
              />
              <span className={styles.switchTrack} />
            </span>
          </label>
          <label className={styles.compactSwitchRow}>
            <span className={styles.compactSwitchLabel}>
              旺季可用課程堂數／商品券
            </span>
            <span className={styles.switch}>
              <input
                type="hidden"
                name="peak_allow_course_voucher"
                value="off"
              />
              <input
                type="checkbox"
                name="peak_allow_course_voucher"
                value="on"
                checked={peakAllowCourseVoucher}
                onChange={(event) => {
                  markDirty();
                  setPeakAllowCourseVoucher(event.target.checked);
                }}
                aria-label="旺季可用課程堂數／商品券"
              />
              <span className={styles.switchTrack} />
            </span>
          </label>
        </div>

        <p className={styles.compactHint}>
          付款開關預設全開（允許），由店家自行決定；只影響預約日期落在旺季期間的預約。
        </p>
        <details className={styles.switchHelp}>
          <summary>開關說明</summary>
          <ul>
            <li>啟用旺季模式：旺季期間的線上預約需付訂金。</li>
            <li>儲值會員免匯款：儲值金餘額足夠時自動圈存訂金，客人不需匯款。</li>
            <li>
              旺季可用儲值金結帳：關閉後，旺季預約結帳頁暫停使用儲值金扣款（管理者仍可逐筆手動覆寫）。
            </li>
            <li>
              旺季訂金可用儲值金圈存：關閉後，旺季預約不自動圈存訂金，客人改為匯款或由店家免收。
            </li>
            <li>
              旺季可用課程堂數／商品券：關閉後，旺季預約結帳頁暫停使用課程堂數與商品券（管理者仍可逐筆手動覆寫）。
            </li>
          </ul>
        </details>

        <div className={styles.fieldPair}>
          <label className={styles.field}>
            <span>旺季開始日期</span>
            <input
              name="peak_start_date"
              type="date"
              defaultValue={initial.peakStartDate}
              className={styles.input}
            />
          </label>
          <label className={styles.field}>
            <span>旺季結束日期</span>
            <input
              name="peak_end_date"
              type="date"
              defaultValue={initial.peakEndDate}
              className={styles.input}
            />
          </label>
        </div>
      </section>

      <section
        id="settings-waitlist-deposit"
        className={`${styles.card} ${styles.collapseCard}`}
      >
        <button
          type="button"
          className={styles.summaryRow}
          aria-expanded={openWaitlistDeposit}
          aria-controls="waitlist-deposit-panel"
          onClick={() => setOpenWaitlistDeposit((current) => !current)}
        >
          <span className={styles.summaryLabel}>候補與訂金</span>
          <span className={styles.summaryValue}>
            <span className={styles.summaryText}>{waitlistDepositSummary}</span>
            <ChevronIcon open={openWaitlistDeposit} />
          </span>
        </button>
        <div
          id="waitlist-deposit-panel"
          className={styles.collapseBody}
          hidden={!openWaitlistDeposit}
        >
          <p className={styles.sectionHintTight}>
            客人候補到空位後，需在指定期限內完成認領，逾時自動釋出給下一位。
          </p>
          <div className={styles.fieldGroup}>
            <div className={styles.fieldPair}>
              <label className={styles.field}>
                <span>候補認領期限（小時）</span>
                <input
                  name="waitlist_claim_hours"
                  type="number"
                  min={1}
                  max={72}
                  step={1}
                  value={waitlistClaimHours}
                  onChange={(event) => {
                    markDirty();
                    setWaitlistClaimHours(event.target.value);
                  }}
                  className={styles.input}
                />
              </label>
              <label className={styles.field}>
                <span>訂金金額（NT$）</span>
                <input
                  name="peak_deposit_amount"
                  type="number"
                  min={1}
                  max={100000}
                  step={1}
                  value={peakDepositAmount}
                  onChange={(event) => {
                    markDirty();
                    setPeakDepositAmount(event.target.value);
                  }}
                  className={styles.input}
                />
              </label>
            </div>

            <div className={styles.field}>
              <span>候補 LINE 通知自動核准</span>
              <label className={styles.compactSwitchRow}>
                <span className={styles.compactSwitchLabel}>
                  開啟後候補 LINE 通知自動發送；關閉時進待發送通知等待人工核准
                </span>
                <span className={styles.switch}>
                  <input
                    type="hidden"
                    name="waitlist_line_auto_approve"
                    value="off"
                  />
                  <input
                    type="checkbox"
                    name="waitlist_line_auto_approve"
                    value="on"
                    checked={waitlistLineAutoApprove}
                    onChange={(event) => {
                      markDirty();
                      setWaitlistLineAutoApprove(event.target.checked);
                    }}
                    aria-label="候補 LINE 通知自動核准"
                  />
                  <span className={styles.switchTrack} />
                </span>
              </label>
              <p className={styles.sectionHintTight}>
                預設關閉：候補認領 Email 維持自動寄送，LINE 通知先進入「待發送通知」由店家核准後發送。
              </p>
            </div>

            <div className={styles.subsectionTitle}>訂金與匯款資訊</div>

            <div className={styles.fieldPair}>
              <label className={styles.field}>
                <span>匯款期限（小時）</span>
                <input
                  name="peak_deposit_due_hours"
                  type="number"
                  min={1}
                  max={72}
                  step={1}
                  defaultValue={initial.peakDepositDueHours}
                  className={styles.input}
                />
              </label>
              <label className={styles.field}>
                <span>銀行代碼</span>
                <input
                  name="bank_code"
                  defaultValue={initial.bankCode}
                  className={styles.input}
                  placeholder="例如：013"
                />
              </label>
            </div>

            <div className={styles.fieldPair}>
              <label className={styles.field}>
                <span>銀行名稱</span>
                <input
                  name="bank_name"
                  defaultValue={initial.bankName}
                  className={styles.input}
                  placeholder="例如：國泰世華銀行"
                />
              </label>
              <label className={styles.field}>
                <span>戶名</span>
                <input
                  name="bank_account_name"
                  defaultValue={initial.bankAccountName}
                  className={styles.input}
                  placeholder="帳戶戶名"
                />
              </label>
            </div>

            <label className={styles.field}>
              <span>匯款帳號</span>
              <input
                name="bank_account"
                defaultValue={initial.bankAccount}
                className={styles.input}
                placeholder="銀行帳號"
              />
            </label>
          </div>
        </div>
      </section>

      <section
        id="settings-topup"
        className={`${styles.card} ${styles.collapseCard}`}
      >
        <button
          type="button"
          className={styles.summaryRow}
          aria-expanded={openTopup}
          aria-controls="topup-panel"
          onClick={() => setOpenTopup((current) => !current)}
        >
          <span className={styles.summaryLabel}>儲值方案</span>
          <span className={styles.summaryValue}>
            <span className={styles.summaryText}>{topupSummary}</span>
            <ChevronIcon open={openTopup} />
          </span>
        </button>
        <div id="topup-panel" className={styles.collapseBody} hidden={!openTopup}>
          <p className={styles.sectionHintTight}>
            客人儲值時可選的三檔方案，可調整儲值金額與贈送商品券金額；自訂金額不贈券，贈券欄可手填。
          </p>
          <div className={styles.fieldGroup}>
            {topupPlans.map((plan, index) => (
              <div key={index} className={styles.topupRow}>
                <p className={styles.topupIndex}>方案 {index + 1}</p>
                <div className={styles.topupFields}>
                  <label className={styles.field}>
                    <span>儲值金額（NT$）</span>
                    <input
                      value={plan.amount}
                      onChange={(event) =>
                        updateTopupPlan(index, "amount", event.target.value)
                      }
                      className={styles.input}
                      inputMode="numeric"
                      pattern="[0-9]*"
                      aria-label={`方案 ${index + 1} 儲值金額`}
                    />
                  </label>
                  <label className={styles.field}>
                    <span>贈商品券（NT$）</span>
                    <input
                      value={plan.bonus}
                      onChange={(event) =>
                        updateTopupPlan(index, "bonus", event.target.value)
                      }
                      className={styles.input}
                      inputMode="numeric"
                      pattern="[0-9]*"
                      aria-label={`方案 ${index + 1} 贈券金額`}
                    />
                  </label>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section
        id="settings-notifications"
        className={`${styles.card} ${styles.collapseCard}`}
      >
        <button
          type="button"
          className={styles.summaryRow}
          aria-expanded={openNotifications}
          aria-controls="notifications-panel"
          onClick={() => setOpenNotifications((current) => !current)}
        >
          <span className={styles.summaryLabel}>Email 通知</span>
          <span className={styles.summaryValue}>
            <span className={styles.summaryText}>
              已開啟 {enabledNotificationCount}／4 項
            </span>
            <ChevronIcon open={openNotifications} />
          </span>
        </button>
        <div
          id="notifications-panel"
          className={styles.collapseBody}
          hidden={!openNotifications}
        >
          <p className={styles.sectionHintTight}>
            預約確認信與提醒信會寄到客人預約時填寫的 Email；售後照護信於結帳完成後寄出（服務有售後說明才寄）。
          </p>
          <div className={styles.notificationList}>
            <label className={styles.notificationRow}>
              <span className={styles.notificationText}>
                <span className={styles.notificationTitle}>預約確認信</span>
                <span className={styles.notificationHint}>
                  預約成功後寄出，含服務、時間、地址與取消／改期連結
                </span>
              </span>
              <span className={styles.switch}>
                <input
                  type="checkbox"
                  name="notification_confirm"
                  checked={notificationConfirm}
                  onChange={(event) => {
                    markDirty();
                    setNotificationConfirm(event.target.checked);
                  }}
                  aria-label="預約確認信"
                />
                <span className={styles.switchTrack} />
              </span>
            </label>
            <label className={styles.notificationRow}>
              <span className={styles.notificationText}>
                <span className={styles.notificationTitle}>預約提醒信</span>
                <span className={styles.notificationHint}>
                  前一天與當天前 2 小時各寄一封；21:30–08:00 會延到早上 8 點寄
                </span>
              </span>
              <span className={styles.switch}>
                <input
                  type="checkbox"
                  name="notification_reminder"
                  checked={notificationReminder}
                  onChange={(event) => {
                    markDirty();
                    setNotificationReminder(event.target.checked);
                  }}
                  aria-label="預約提醒信"
                />
                <span className={styles.switchTrack} />
              </span>
            </label>
            <label className={styles.notificationRow}>
              <span className={styles.notificationText}>
                <span className={styles.notificationTitle}>售後照護信</span>
                <span className={styles.notificationHint}>
                  結帳完成後寄出服務的售後說明
                </span>
              </span>
              <span className={styles.switch}>
                <input
                  type="checkbox"
                  name="notification_aftercare"
                  checked={notificationAftercare}
                  onChange={(event) => {
                    markDirty();
                    setNotificationAftercare(event.target.checked);
                  }}
                  aria-label="售後照護信"
                />
                <span className={styles.switchTrack} />
              </span>
            </label>
            <label className={styles.notificationRow}>
              <span className={styles.notificationText}>
                <span className={styles.notificationTitle}>
                  權益到期自動提醒
                </span>
                <span className={styles.notificationHint}>
                  免費補前 14 天、補睫半價前 7 天、免費修補前 2
                  天自動寄一次
                </span>
              </span>
              <span className={styles.switch}>
                <input
                  type="checkbox"
                  name="notification_entitlement_expiry"
                  checked={notificationEntitlementExpiry}
                  onChange={(event) => {
                    markDirty();
                    setNotificationEntitlementExpiry(event.target.checked);
                  }}
                  aria-label="權益到期自動提醒"
                />
                <span className={styles.switchTrack} />
              </span>
            </label>
          </div>
        </div>
      </section>

      <section id="settings-line" className={styles.card}>
        <div className={styles.lineHead}>
          <div>
            <h2 className={styles.sectionTitleInline}>LINE 連線</h2>
            <p className={styles.sectionHintTight}>
              設定官方帳號 ID 與 Messaging API Access Token；客人端「先諮詢」會開啟 LINE 官方帳號並帶入預填訊息。
            </p>
          </div>
          <span
            className={
              lineConnection.configured
                ? styles.lineBadgeOn
                : styles.lineBadgeOff
            }
          >
            {lineConnection.configured ? "Token 已設定" : "Token 未設定"}
          </span>
        </div>
        {lineConnection.migrationMissing && (
          <p className={styles.lineMigrationHint} role="alert">
            尚未套用 LINE 連線 migration（20261223_0030_line_connection.sql），儲存後才會生效。
          </p>
        )}
        <div className={styles.fieldGroup}>
          <label className={styles.field}>
            <span>官方帳號 ID（@開頭）</span>
            <input
              name="line_oa_id"
              value={lineOaId}
              onChange={(event) => {
                markDirty();
                setLineOaId(event.target.value);
                setLineTestResult(null);
              }}
              className={styles.input}
              maxLength={80}
              placeholder="例如 @nuna_beauty"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <label className={styles.field}>
            <span className={styles.lineTokenLabelRow}>
              <span>Messaging API Access Token</span>
              <span className={styles.lineTokenHint}>
                {lineConnection.configured
                  ? "留空表示不變更"
                  : "尚未設定，請輸入 Token"}
              </span>
            </span>
            <input
              name="line_messaging_token"
              type="password"
              value={lineToken}
              onChange={(event) => {
                markDirty();
                setLineToken(event.target.value);
                setLineTestResult(null);
              }}
              className={styles.input}
              maxLength={500}
              placeholder={
                lineConnection.tokenMask
                  ? lineConnection.tokenMask
                  : lineConnection.configured
                    ? "已設定（無法顯示末碼，建議重新輸入）"
                    : "請輸入 Messaging API Access Token"
              }
              autoComplete="new-password"
              spellCheck={false}
            />
          </label>
          <p className={styles.lineSecretNote}>
            Token 以 AES-256-GCM 加密儲存，只顯示末碼，客人端與頁面原始碼都看不到完整 Token。
          </p>
          <div className={styles.lineTestRow}>
            <BusyButton
              type="button"
              className={styles.lineTestButton}
              busy={lineTestPending}
              busyText="測試中…"
              onClick={() => void handleLineTest()}
            >
              測試連線
            </BusyButton>
            {lineTestResult && (
              <p
                className={
                  lineTestResult.ok
                    ? styles.lineTestSuccess
                    : styles.lineTestError
                }
                role={lineTestResult.ok ? "status" : "alert"}
              >
                {lineTestResult.message}
              </p>
            )}
          </div>
          <div className={styles.lineDivider} />
          <div className={styles.richMenuBlock}>
            <div className={styles.richMenuHead}>
              <h3 className={styles.richMenuTitle}>上傳圖文選單</h3>
              <span className={styles.richMenuBadge}>2500×1686</span>
            </div>
            <p className={styles.richMenuHint}>
              上傳 JPG／PNG（≤1MB）。系統會用已儲存的 Access Token
              先刪除舊選單，再建立新選單、上傳圖片並設為預設。若剛修改官方帳號
              ID 或 Token，請先按下方「儲存設定」。
            </p>
            <p className={styles.richMenuTargets}>
              固定七個點擊區：作品牆、線上預約、好物推薦、我的預約、會員中心、優惠活動、先諮詢。
            </p>
            <label className={styles.richMenuPick}>
              <input
                type="file"
                accept="image/jpeg,image/png"
                className={styles.richMenuFileInput}
                disabled={richMenuUploading}
                aria-label="選擇圖文選單圖片"
                onChange={(event) => void handleRichMenuFileChange(event)}
              />
              <span className={styles.richMenuPickLabel}>選擇圖片</span>
              <span className={styles.richMenuPickName}>
                {richMenuFile
                  ? `${richMenuFile.name}（${Math.round(richMenuFile.size / 1024)} KB）`
                  : "JPG／PNG、2500×1686、≤1MB"}
              </span>
            </label>
            {richMenuPreview && (
              <div className={styles.richMenuPreviewWrap}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={richMenuPreview}
                  alt="圖文選單預覽"
                  className={styles.richMenuPreview}
                />
              </div>
            )}
            <div className={styles.lineTestRow}>
              <BusyButton
                type="button"
                className={styles.richMenuUploadButton}
                busy={richMenuUploading}
                busyText="上傳中…"
                onClick={() => void handleRichMenuUpload()}
              >
                上傳圖文選單
              </BusyButton>
              {richMenuResult && (
                <p
                  className={
                    richMenuResult.ok
                      ? styles.lineTestSuccess
                      : styles.lineTestError
                  }
                  role={richMenuResult.ok ? "status" : "alert"}
                >
                  {richMenuResult.message}
                </p>
              )}
            </div>
          </div>
        </div>
      </section>

      <section
        id="settings-preview"
        className={`${styles.card} ${styles.collapseCard}`}
      >
        <button
          type="button"
          className={styles.summaryRow}
          aria-expanded={openPreview}
          aria-controls="preview-panel"
          onClick={() => setOpenPreview((current) => !current)}
        >
          <span className={styles.summaryLabel}>即時預覽</span>
          <span className={styles.summaryValue}>
            <span className={styles.summaryText}>主題配色卡片</span>
            <ChevronIcon open={openPreview} />
          </span>
        </button>
        <div
          id="preview-panel"
          className={styles.collapseBody}
          hidden={!openPreview}
        >
          <div className={styles.previewBoard} style={{ background }}>
            <div
              className={styles.previewCard}
              style={{ borderColor: previewLine }}
            >
              {nameEn && (
                <p className={styles.previewEn} style={{ color: secondary }}>
                  {nameEn}
                </p>
              )}
              <p
                className={`${styles.previewName} ${styles.serif}`}
                style={{ color: primary }}
              >
                {name || "店名"}
              </p>
              <div className={styles.previewBars} aria-hidden="true">
                {categoryColors.map((color, index) => (
                  <span key={index} style={{ background: color }} />
                ))}
              </div>
              <div className={styles.previewRow}>
                <span
                  className={styles.previewTag}
                  style={{
                    color: previewInkSoft,
                    background: previewSoft,
                    borderColor: previewLine,
                  }}
                >
                  先諮詢
                </span>
                <span
                  className={styles.previewButton}
                  style={{ background: primary }}
                >
                  直接預約
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <div className={styles.saveBar}>
        <div className={styles.saveBarInner}>
          {state.error && (
            <p className={styles.saveError} role="alert">
              {state.error}
            </p>
          )}
          {!state.error && saveFeedback && (
            <p className={styles.saveFeedback} role="status">
              {saveFeedback}
            </p>
          )}
          <BusyButton
            type="submit"
            className={dirty ? styles.saveButtonActive : styles.saveButtonIdle}
            busy={pending}
            disabled={!dirty}
          >
            儲存設定
          </BusyButton>
        </div>
      </div>
    </form>
  );
}
