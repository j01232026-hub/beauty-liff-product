"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import {
  resolveHeaderBanner,
  type HeaderBackgroundSource,
} from "@/lib/header-background";
import {
  buildBuiltinLogoCode,
  normalizeLogoState,
  parseBuiltinLogoCode,
  resolveLogoPalette,
  resolveShopLogoUrl,
} from "@/lib/shop-logo";
import type { ShopSettings } from "@/lib/shop-settings";
import {
  DEFAULT_THEME,
  THEME_PRESETS,
  type ThemeColors,
} from "@/lib/theme";
import { updateShopSettingsAction } from "./actions";
import HeaderBackgroundField from "../header-background-field";
import ShopLogoField from "../shop-logo-field";
import styles from "./settings.module.css";

const WEEKDAYS = [
  { value: 0, label: "週日" },
  { value: 1, label: "週一" },
  { value: 2, label: "週二" },
  { value: 3, label: "週三" },
  { value: 4, label: "週四" },
  { value: 5, label: "週五" },
  { value: 6, label: "週六" },
];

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

export default function SettingsForm({ initial }: { initial: ShopSettings }) {
  const [state, formAction, pending] = useActionState(
    updateShopSettingsAction,
    {},
  );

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
  const [closedWeekdays, setClosedWeekdays] = useState<number[]>(
    initial.closedWeekdays,
  );
  const [topupPlans, setTopupPlans] = useState<{ amount: string; bonus: string }[]>(
    () =>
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

  const updateTopupPlan = (
    index: number,
    field: "amount" | "bonus",
    value: string,
  ) => {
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
    setPrimary(presetColors.primary);
    setSecondary(presetColors.secondary);
    setBackground(presetColors.background);
    setCategoryColors([...presetColors.categoryColors]);
  };

  const toggleWeekday = (day: number) => {
    setClosedWeekdays((prev) =>
      prev.includes(day)
        ? prev.filter((value) => value !== day)
        : [...prev, day].sort((a, b) => a - b),
    );
  };

  const setCategoryColorAt = (index: number, value: string) => {
    setCategoryColors((prev) =>
      prev.map((color, i) => (i === index ? value : color)),
    );
  };

  const previewSoft = `${secondary}2e`;
  const previewLine = `${secondary}88`;
  const previewInkSoft = `${primary}b0`;

  return (
    <form action={formAction} className={styles.form}>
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

      <section className={styles.card}>
        <h2 className={styles.sectionTitle}>基本資料</h2>
        <div className={styles.fieldGroup}>
          <label className={styles.field}>
            <span>店名</span>
            <input
              name="name"
              value={name}
              onChange={(event) => setName(event.target.value)}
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
              onChange={(event) => setNameEn(event.target.value)}
              className={styles.input}
              maxLength={80}
              placeholder="例如：NUNA STUDIO（可留空）"
            />
          </label>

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

      <section className={styles.card}>
        <h2 className={styles.sectionTitle}>儲值方案</h2>
        <p className={styles.sectionHint}>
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
      </section>

      <section className={styles.card}>
        <h2 className={styles.sectionTitle}>營業資訊</h2>
        <div className={styles.fieldGroup}>
          <div className={styles.timeGrid}>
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
            <span>公休日（可複選）</span>
            <div className={styles.weekdayChips}>
              {WEEKDAYS.map((day) => {
                const checked = closedWeekdays.includes(day.value);
                return (
                  <label
                    key={day.value}
                    className={
                      checked ? styles.chipActive : styles.chip
                    }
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

      <section className={styles.card}>
        <h2 className={styles.sectionTitle}>圖像與連結</h2>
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
            onSelectCustom={(url) =>
              setLogoState({
                source: "custom",
                customUrl: url,
                builtinCode: "",
              })
            }
            onSelectBuiltin={(code) =>
              setLogoState({
                source: "builtin",
                customUrl: "",
                builtinCode: code,
              })
            }
            onRemove={() =>
              setLogoState({
                source: "none",
                customUrl: "",
                builtinCode: "",
              })
            }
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
      </section>

      <section className={styles.card}>
        <h2 className={styles.sectionTitle}>候補名單</h2>
        <p className={styles.sectionHint}>
          客人候補到空位後，需在此期限內完成認領，逾時自動釋出給下一位。
        </p>
        <label className={styles.field}>
          <span>候補認領期限（小時）</span>
          <input
            name="waitlist_claim_hours"
            type="number"
            min={1}
            max={72}
            step={1}
            defaultValue={initial.waitlistClaimHours}
            className={styles.input}
          />
        </label>
      </section>

      <section className={styles.card}>
        <h2 className={styles.sectionTitle}>旺季模式</h2>
        <p className={styles.sectionHint}>
          開啟後，預約日期落在旺季起訖期間（含起訖日）需先付訂金保留時段；旺季開啟前已建立的預約不追收。
        </p>
        <div className={styles.notificationList}>
          <label className={styles.notificationRow}>
            <span className={styles.notificationText}>
              <span className={styles.notificationTitle}>啟用旺季模式</span>
              <span className={styles.notificationHint}>
                旺季期間的線上預約需付訂金
              </span>
            </span>
            <span className={styles.switch}>
              <input
                type="checkbox"
                name="peak_mode"
                checked={peakMode}
                onChange={(event) => setPeakMode(event.target.checked)}
                aria-label="啟用旺季模式"
              />
              <span className={styles.switchTrack} />
            </span>
          </label>
          <label className={styles.notificationRow}>
            <span className={styles.notificationText}>
              <span className={styles.notificationTitle}>儲值會員免匯款</span>
              <span className={styles.notificationHint}>
                儲值金餘額足夠時自動圈存訂金，客人不需匯款
              </span>
            </span>
            <span className={styles.switch}>
              <input
                type="checkbox"
                name="peak_deposit_waive_members"
                checked={peakWaiveMembers}
                onChange={(event) => setPeakWaiveMembers(event.target.checked)}
                aria-label="儲值會員免匯款"
              />
              <span className={styles.switchTrack} />
            </span>
          </label>
          <label className={styles.notificationRow}>
            <span className={styles.notificationText}>
              <span className={styles.notificationTitle}>
                旺季可用儲值金結帳
              </span>
              <span className={styles.notificationHint}>
                關閉後，旺季預約結帳頁暫停使用儲值金扣款（管理者仍可逐筆手動覆寫）
              </span>
            </span>
            <span className={styles.switch}>
              <input type="hidden" name="peak_allow_stored_value" value="off" />
              <input
                type="checkbox"
                name="peak_allow_stored_value"
                value="on"
                checked={peakAllowStoredValue}
                onChange={(event) =>
                  setPeakAllowStoredValue(event.target.checked)
                }
                aria-label="旺季可用儲值金結帳"
              />
              <span className={styles.switchTrack} />
            </span>
          </label>
          <label className={styles.notificationRow}>
            <span className={styles.notificationText}>
              <span className={styles.notificationTitle}>
                旺季訂金可用儲值金圈存
              </span>
              <span className={styles.notificationHint}>
                關閉後，旺季預約不自動圈存訂金，客人改為匯款或由店家免收
              </span>
            </span>
            <span className={styles.switch}>
              <input type="hidden" name="peak_allow_deposit_hold" value="off" />
              <input
                type="checkbox"
                name="peak_allow_deposit_hold"
                value="on"
                checked={peakAllowDepositHold}
                onChange={(event) =>
                  setPeakAllowDepositHold(event.target.checked)
                }
                aria-label="旺季訂金可用儲值金圈存"
              />
              <span className={styles.switchTrack} />
            </span>
          </label>
          <label className={styles.notificationRow}>
            <span className={styles.notificationText}>
              <span className={styles.notificationTitle}>
                旺季可用課程堂數／商品券
              </span>
              <span className={styles.notificationHint}>
                關閉後，旺季預約結帳頁暫停使用課程堂數與商品券（管理者仍可逐筆手動覆寫）
              </span>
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
                onChange={(event) =>
                  setPeakAllowCourseVoucher(event.target.checked)
                }
                aria-label="旺季可用課程堂數／商品券"
              />
              <span className={styles.switchTrack} />
            </span>
          </label>
        </div>
        <p className={styles.sectionHint} style={{ marginTop: 12 }}>
          以上三個開關預設全開（允許），由店家自行決定；只影響預約日期落在旺季期間的預約，非旺季不受影響。
        </p>
        <div className={styles.fieldGroup} style={{ marginTop: 16 }}>
          <div className={styles.fieldRow}>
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
          <div className={styles.fieldRow}>
            <label className={styles.field}>
              <span>訂金金額（NT$）</span>
              <input
                name="peak_deposit_amount"
                type="number"
                min={1}
                max={100000}
                step={1}
                defaultValue={initial.peakDepositAmount}
                className={styles.input}
              />
            </label>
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
          </div>
          <div className={styles.fieldRow}>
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
              <span>銀行代碼</span>
              <input
                name="bank_code"
                defaultValue={initial.bankCode}
                className={styles.input}
                placeholder="例如：013"
              />
            </label>
          </div>
          <div className={styles.fieldRow}>
            <label className={styles.field}>
              <span>匯款帳號</span>
              <input
                name="bank_account"
                defaultValue={initial.bankAccount}
                className={styles.input}
                placeholder="銀行帳號"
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
        </div>
      </section>

      <section className={styles.card}>
        <h2 className={styles.sectionTitle}>Email 通知</h2>
        <p className={styles.sectionHint}>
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
                onChange={(event) =>
                  setNotificationConfirm(event.target.checked)
                }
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
                onChange={(event) =>
                  setNotificationReminder(event.target.checked)
                }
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
                onChange={(event) =>
                  setNotificationAftercare(event.target.checked)
                }
                aria-label="售後照護信"
              />
              <span className={styles.switchTrack} />
            </span>
          </label>
          <label className={styles.notificationRow}>
            <span className={styles.notificationText}>
              <span className={styles.notificationTitle}>權益到期自動提醒</span>
              <span className={styles.notificationHint}>
                免費補前 14 天、補睫半價前 7 天、免費修補前 2 天自動寄一次
              </span>
            </span>
            <span className={styles.switch}>
              <input
                type="checkbox"
                name="notification_entitlement_expiry"
                checked={notificationEntitlementExpiry}
                onChange={(event) =>
                  setNotificationEntitlementExpiry(event.target.checked)
                }
                aria-label="權益到期自動提醒"
              />
              <span className={styles.switchTrack} />
            </span>
          </label>
        </div>
      </section>

      <section className={styles.card}>
        <h2 className={styles.sectionTitle}>主題配色</h2>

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
                    <span className={styles.presetLabel}>{preset.label}</span>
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
                  onChange={(event) => setPrimary(event.target.value)}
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
                  onChange={(event) => setSecondary(event.target.value)}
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
                  onChange={(event) => setBackground(event.target.value)}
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
      </section>

      <section className={styles.card}>
        <h2 className={styles.sectionTitle}>表頭背景</h2>
        <p className={styles.sectionHint}>
          顯示在客人首頁 Logo 與店名那一條；分類膠囊區與瀑布流維持原本奶茶底不變。
        </p>

        <div className={styles.notificationList}>
          <label className={styles.notificationRow}>
            <span className={styles.notificationText}>
              <span className={styles.notificationTitle}>顯示表頭背景</span>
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
                onChange={(event) => setHeaderBgEnabled(event.target.checked)}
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
                    onChange={() => setHeaderBgSource(option.value)}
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
          <p className={styles.sectionHint}>
            表頭背景已關閉，首頁表頭使用純主題色底（開啟後可選擇來源）。
          </p>
        )}

        {headerBgEnabled && headerBgSource === "builtin" && (
          <div className={styles.headerPreviewBlock}>
            <p className={styles.headerPreviewNote}>
              目前主題配色「{activeHeaderBanner.presetLabel}」自動對應內建背景：
              {activeHeaderBanner.label}（只儲存編號，不儲存圖片）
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
            <p className={styles.sectionHint}>
              背景圖上會自動加上約 50% 主題底色遮罩與輕微模糊，確保店名與頭像清楚可讀；切換主題配色時內建背景會自動跟著更換。
            </p>
          </div>
        )}

        {headerBgEnabled && headerBgSource === "custom" && (
          <HeaderBackgroundField
            value={headerBgImageUrl}
            onChange={setHeaderBgImageUrl}
          />
        )}

        {headerBgEnabled && headerBgSource === "off" && (
          <p className={styles.sectionHint}>
            已選擇關閉背景，首頁表頭使用純主題色底。
          </p>
        )}
      </section>

      <section className={styles.card}>
        <h2 className={styles.sectionTitle}>即時預覽</h2>
        <div
          className={styles.previewBoard}
          style={{ background }}
        >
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
      </section>

      {state.error && (
        <p className={styles.formError} role="alert">
          {state.error}
        </p>
      )}

      <button type="submit" className={styles.saveButton} disabled={pending}>
        {pending ? "儲存中…" : "儲存設定"}
      </button>
    </form>
  );
}
