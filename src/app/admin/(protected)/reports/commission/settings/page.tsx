import Link from "next/link";
import { connection } from "next/server";
import BusyButton from "@/components/busy-button";
import { requireAdmin } from "@/lib/admin-auth";
import {
  COMMISSION_CATEGORY_KEYS,
  COMMISSION_CATEGORY_LABELS,
} from "@/lib/commission";
import { loadCommissionSetup } from "@/lib/commission-report";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import styles from "../commission.module.css";
import {
  updateCommissionShopAction,
  updateStaffCommissionRatesAction,
} from "./actions";

export const instant = false;
export const prefetch = "force-disabled";

type CommissionSettingsPageProps = {
  searchParams: Promise<{
    staff?: string;
    notice?: string;
    type?: string;
  }>;
};

export default async function CommissionSettingsPage({
  searchParams,
}: CommissionSettingsPageProps) {
  await connection();
  await requireAdmin();

  const params = await searchParams;
  const notice = typeof params.notice === "string" && params.notice ? params.notice : null;
  const noticeType = params.type === "success" ? "success" : "error";
  const shop = await getCurrentShopSettings();

  const setup = shop ? await loadCommissionSetup(shop.id) : null;

  return (
    <div className={styles.content}>
      <Link href="/admin/reports/commission" className={styles.backLink}>
        ‹ 返回抽成報表
      </Link>

      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>抽成設定</h1>
          <p className={styles.subtitle}>
            設定店家預設比例與每位美容師各分類抽成；未設定的分類使用店家預設。
          </p>
        </div>
      </header>

      {notice && (
        <p
          className={noticeType === "success" ? styles.noticeSuccess : styles.noticeError}
          role={noticeType === "error" ? "alert" : "status"}
        >
          {notice}
        </p>
      )}

      {!setup || !setup.ok ? (
        <section className={`${styles.card} ${styles.errorCard}`} role="alert">
          <p className={styles.errorText}>
            {setup && !setup.ok ? setup.error : "目前無法讀取抽成設定，請稍後再試。"}
          </p>
        </section>
      ) : (
        (() => {
          const selectedStaff =
            setup.staffList.find((staff) => staff.id === params.staff) ??
            setup.staffList.find((staff) => staff.isOwner) ??
            setup.staffList[0] ??
            null;
          const selectedRates = new Map(
            setup.rates
              .filter((row) => row.staff_id === selectedStaff?.id)
              .map((row) => [row.category_key, row.rate]),
          );

          return (
            <>
              <section className={styles.card} aria-label="店家抽成預設">
                <h2 className={styles.sectionTitle}>店家預設</h2>
                <p className={styles.settingsHint} style={{ marginTop: 6 }}>
                  未設定分類比例時一律使用店家預設；比例以結帳當下為準寫入快照，之後調整不影響舊單。
                </p>
                <form action={updateCommissionShopAction}>
                  {selectedStaff && (
                    <input type="hidden" name="staff" value={selectedStaff.id} />
                  )}
                  <div className={styles.fieldRow}>
                    <label className={styles.fieldText} htmlFor="commission_default_rate">
                      <strong>店家預設抽成比例</strong>
                      <span>0–100 整數，預設 30%</span>
                    </label>
                    <div className={styles.rateInputWrap}>
                      <input
                        id="commission_default_rate"
                        type="number"
                        name="commission_default_rate"
                        className={styles.defaultInput}
                        min={0}
                        max={100}
                        step={1}
                        required
                        defaultValue={setup.defaultRate}
                      />
                      <span>%</span>
                    </div>
                  </div>
                  <div className={styles.fieldRow}>
                    <div className={styles.fieldText}>
                      <strong>顯示抽成金額</strong>
                      <span>
                        開啟後報表顯示抽成金額；一人店可關閉，只顯示店主業績（仍會保留結帳當下比例快照）。
                      </span>
                    </div>
                    <label className={styles.checkboxLabel}>
                      <input type="hidden" name="commission_enabled" value="off" />
                      <input
                        type="checkbox"
                        name="commission_enabled"
                        value="on"
                        defaultChecked={setup.enabled}
                        aria-label="顯示抽成金額"
                      />
                      <span>開啟顯示</span>
                    </label>
                  </div>
                  <div className={styles.formActions}>
                    <BusyButton type="submit" className={styles.saveButton} busyText="儲存中…">
                      儲存店家預設
                    </BusyButton>
                  </div>
                </form>
              </section>

              <section className={styles.card} aria-label="美容師抽成比例">
                <div className={styles.cardTopRow}>
                  <h2 className={styles.sectionTitle}>美容師抽成比例</h2>
                  <span className={styles.sectionHint}>
                    未設定分類預設 {setup.defaultRate}%
                  </span>
                </div>

                {setup.staffList.length === 0 ? (
                  <p className={styles.emptyText} style={{ marginTop: 10 }}>
                    目前沒有可設定的美容師，請先到「人員與班表」新增。
                  </p>
                ) : (
                  <>
                    {setup.staffList.length > 1 && (
                      <div
                        className={styles.staffTabs}
                        style={{ marginTop: 12 }}
                        role="tablist"
                        aria-label="選擇美容師"
                      >
                        {setup.staffList.map((staff) => (
                          <Link
                            key={staff.id}
                            href={`/admin/reports/commission/settings?staff=${staff.id}`}
                            className={
                              selectedStaff?.id === staff.id
                                ? `${styles.staffTab} ${styles.staffTabActive}`
                                : styles.staffTab
                            }
                            role="tab"
                            aria-selected={selectedStaff?.id === staff.id}
                          >
                            {staff.name}
                            {staff.isOwner ? "・店主" : ""}
                          </Link>
                        ))}
                      </div>
                    )}

                    {selectedStaff && (
                      <form
                        action={updateStaffCommissionRatesAction}
                        style={{ marginTop: 12 }}
                      >
                        <input type="hidden" name="staff_id" value={selectedStaff.id} />
                        <p className={styles.settingsHint}>
                          美容師：{selectedStaff.name}
                          {selectedStaff.isOwner ? "（店主）" : ""}；留空代表使用店家預設{" "}
                          {setup.defaultRate}%。
                        </p>
                        <ul className={styles.categorySettingsList}>
                          {COMMISSION_CATEGORY_KEYS.map((key) => (
                            <li key={key} className={styles.rateRow}>
                              <label
                                className={styles.rateLabel}
                                htmlFor={`rate_${key}`}
                              >
                                <strong>{COMMISSION_CATEGORY_LABELS[key]}</strong>
                                <span>
                                  目前：
                                  {selectedRates.has(key)
                                    ? `${selectedRates.get(key)}%`
                                    : `未設定，用店家預設 ${setup.defaultRate}%`}
                                </span>
                              </label>
                              <div className={styles.rateInputWrap}>
                                <input
                                  id={`rate_${key}`}
                                  type="number"
                                  name={`rate_${key}`}
                                  className={styles.rateInput}
                                  min={0}
                                  max={100}
                                  step={1}
                                  inputMode="numeric"
                                  placeholder={`${setup.defaultRate}`}
                                  defaultValue={
                                    selectedRates.has(key)
                                      ? selectedRates.get(key)
                                      : ""
                                  }
                                  aria-label={`${COMMISSION_CATEGORY_LABELS[key]}抽成比例`}
                                />
                                <span>%</span>
                              </div>
                            </li>
                          ))}
                        </ul>
                        <div className={styles.formActions}>
                          <BusyButton
                            type="submit"
                            className={styles.saveButton}
                            busyText="儲存中…"
                          >
                            儲存抽成比例
                          </BusyButton>
                        </div>
                      </form>
                    )}
                  </>
                )}
              </section>
            </>
          );
        })()
      )}
    </div>
  );
}
