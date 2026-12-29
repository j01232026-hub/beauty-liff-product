"use client";

import { useRef, useState } from "react";
import BusyButton from "@/components/busy-button";
import {
  formatTopupPlanBonus,
  formatTopupPlanLabel,
  formatTwd,
  type TopupBonusType,
  type TopupPlan,
} from "@/lib/wallet";
import type { CourseServiceOption } from "@/lib/course";
import {
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
} from "../../checkout/types";
import { createWalletSaleAction } from "../wallet-actions";
import type {
  SalePaymentMethod,
  WalletSaleInput,
} from "../wallet-sale-types";
import styles from "../customers.module.css";

type SaleTab = "topup" | "course" | "opening";

type WalletSaleLauncherProps = {
  customerId: string;
  customerName: string;
  topupPlans: TopupPlan[];
  courseServices: CourseServiceOption[];
};

function digitsOnly(value: string): string {
  return value.replace(/\D/g, "").slice(0, 9);
}

function parseAmount(value: string): number {
  if (!value) return 0;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

export default function WalletSaleLauncher({
  customerId,
  customerName,
  topupPlans,
  courseServices,
}: WalletSaleLauncherProps) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<SaleTab>("topup");

  const [planIndex, setPlanIndex] = useState<number | "custom">(() =>
    topupPlans.length > 0 ? 0 : "custom",
  );
  const [customAmount, setCustomAmount] = useState("");
  const [customBonusType, setCustomBonusType] =
    useState<TopupBonusType>("voucher");
  const [customBonus, setCustomBonus] = useState("0");
  const [topupMethod, setTopupMethod] = useState<SalePaymentMethod>("cash");

  const [courseServiceId, setCourseServiceId] = useState(
    courseServices[0]?.id ?? "",
  );
  const [coursePrice, setCoursePrice] = useState(() => {
    const price = courseServices[0]?.price ?? 0;
    return price > 0 ? String(price) : "";
  });
  const [purchasedSessions, setPurchasedSessions] = useState("10");
  const [giftSessions, setGiftSessions] = useState("1");
  const [courseMethod, setCourseMethod] =
    useState<SalePaymentMethod>("cash");

  const [openingStored, setOpeningStored] = useState("");
  const [openingVoucher, setOpeningVoucher] = useState("");
  const [openingSessions, setOpeningSessions] = useState("");
  const [openingNote, setOpeningNote] = useState("");

  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);

  const selectedPlan =
    typeof planIndex === "number"
      ? topupPlans[planIndex] ?? topupPlans[0] ?? null
      : null;
  const isCustomPlan = planIndex === "custom";

  const topupAmount = isCustomPlan
    ? parseAmount(customAmount)
    : selectedPlan?.amount ?? 0;
  const topupBonus = isCustomPlan
    ? parseAmount(customBonus)
    : selectedPlan?.bonus ?? 0;
  const topupBonusType: TopupBonusType = isCustomPlan
    ? customBonusType
    : selectedPlan?.bonusType ?? "voucher";

  const courseTotal =
    parseAmount(coursePrice) * parseAmount(purchasedSessions);
  const collectAmount =
    tab === "topup" ? topupAmount : tab === "course" ? courseTotal : 0;

  const closeModal = () => {
    if (pending) return;
    setOpen(false);
    setError(null);
  };

  const handleServiceChange = (serviceId: string) => {
    setCourseServiceId(serviceId);
    const service = courseServices.find((item) => item.id === serviceId);
    setCoursePrice(service && service.price > 0 ? String(service.price) : "");
  };

  const handleSubmit = async () => {
    if (submittingRef.current) return;
    setError(null);

    let input: WalletSaleInput;
    if (tab === "topup") {
      if (topupAmount <= 0) {
        setError("儲值金額需為大於 0 的整數。");
        return;
      }
      if (topupBonus < 0) {
        setError("贈送金額需為 0 以上的整數。");
        return;
      }
      input = {
        mode: "topup",
        customerId,
        amount: topupAmount,
        bonusType: topupBonusType,
        bonus: topupBonus,
        paymentMethod: topupMethod,
        planLabel:
          !isCustomPlan && selectedPlan
            ? formatTopupPlanLabel(selectedPlan)
            : undefined,
      };
    } else if (tab === "course") {
      if (!courseServiceId) {
        setError("請選擇課程服務。");
        return;
      }
      const purchased = parseAmount(purchasedSessions);
      const gift = parseAmount(giftSessions);
      const price = parseAmount(coursePrice);
      if (purchased <= 0) {
        setError("購買堂數需為大於 0 的整數。");
        return;
      }
      if (gift <= 0) {
        setError("贈送堂數需為大於 0 的整數。");
        return;
      }
      if (price <= 0) {
        setError("課程單價需為大於 0 的整數。");
        return;
      }
      input = {
        mode: "course",
        customerId,
        serviceId: courseServiceId,
        purchasedSessions: purchased,
        giftSessions: gift,
        unitPrice: price,
        paymentMethod: courseMethod,
      };
    } else {
      const stored = parseAmount(openingStored);
      const voucher = parseAmount(openingVoucher);
      const sessions = parseAmount(openingSessions);
      const note = openingNote.trim();
      if (stored === 0 && voucher === 0 && sessions === 0) {
        setError("請至少填寫一個帳戶的期初餘額。");
        return;
      }
      if (!note) {
        setError("請填寫備註。");
        return;
      }
      input = {
        mode: "opening",
        customerId,
        storedValue: stored,
        productVoucher: voucher,
        courseSessions: sessions,
        note,
      };
    }

    submittingRef.current = true;
    setPending(true);
    let result;
    try {
      result = await createWalletSaleAction(input);
    } catch {
      submittingRef.current = false;
      setPending(false);
      setError("送出失敗，請檢查網路後再試。");
      return;
    }
    setPending(false);
    if (!result.ok) {
      submittingRef.current = false;
      setError(result.error);
      return;
    }

    const notice =
      tab === "topup"
        ? "已完成儲值。"
        : tab === "course"
          ? "已完成購課。"
          : "已儲存期初餘額。";
    const query = new URLSearchParams({ notice });
    // 整頁導覽：確保重新取得最新餘額與流水
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign(`/admin/customers/${customerId}?${query.toString()}`);
  };

  const renderPaymentMethods = (
    selected: SalePaymentMethod,
    onSelect: (method: SalePaymentMethod) => void,
  ) => (
    <div className={styles.field}>
      <span className={styles.fieldLabel}>收款方式</span>
      <div className={styles.payMethods} role="group" aria-label="收款方式">
        {PAYMENT_METHODS.map((method) => (
          <button
            key={method}
            type="button"
            aria-pressed={selected === method}
            className={
              selected === method
                ? styles.payMethodActive
                : styles.payMethod
            }
            onClick={() => onSelect(method)}
          >
            {PAYMENT_METHOD_LABELS[method]}
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <>
      <button
        type="button"
        className={styles.saleButton}
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        儲值 / 購課
      </button>

      {open && (
        <div
          className={styles.saleOverlay}
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) closeModal();
          }}
        >
          <div
            className={styles.saleSheet}
            role="dialog"
            aria-modal="true"
            aria-label="儲值 / 購課"
          >
            <header className={styles.saleHeader}>
              <div>
                <h2 className={styles.saleTitle}>儲值 / 購課</h2>
                <p className={styles.saleSub}>{customerName}</p>
              </div>
              <button
                type="button"
                className={styles.saleClose}
                onClick={closeModal}
                disabled={pending}
                aria-label="關閉"
              >
                ×
              </button>
            </header>

            <div className={styles.saleTabs} role="tablist" aria-label="類型">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "topup"}
                className={
                  tab === "topup" ? styles.saleTabActive : styles.saleTab
                }
                onClick={() => {
                  setTab("topup");
                  setError(null);
                }}
              >
                儲值
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "course"}
                className={
                  tab === "course" ? styles.saleTabActive : styles.saleTab
                }
                onClick={() => {
                  setTab("course");
                  setError(null);
                }}
              >
                購買課程
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "opening"}
                className={
                  tab === "opening" ? styles.saleTabActive : styles.saleTab
                }
                onClick={() => {
                  setTab("opening");
                  setError(null);
                }}
              >
                期初餘額
              </button>
            </div>

            <div className={styles.saleBody}>
              {tab === "topup" && (
                <>
                  <div className={styles.planList} role="group" aria-label="儲值方案">
                    {topupPlans.map((plan, index) => {
                      const selected = planIndex === index;
                      return (
                        <button
                          key={index}
                          type="button"
                          aria-pressed={selected}
                          className={
                            selected ? styles.planRowSelected : styles.planRow
                          }
                          onClick={() => setPlanIndex(index)}
                        >
                          <span className={styles.planMain}>
                            <span className={styles.planTitle}>
                              儲 {plan.amount.toLocaleString("zh-TW")}
                            </span>
                            <span className={styles.planSub}>
                              {formatTopupPlanBonus(plan)}
                            </span>
                          </span>
                          <span className={styles.planDot} aria-hidden="true" />
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      aria-pressed={isCustomPlan}
                      className={
                        isCustomPlan ? styles.planRowSelected : styles.planRow
                      }
                      onClick={() => setPlanIndex("custom")}
                    >
                      <span className={styles.planMain}>
                        <span className={styles.planTitle}>自訂金額</span>
                        <span className={styles.planSub}>
                          不贈送，贈送方式與金額可手動選填
                        </span>
                      </span>
                      <span className={styles.planDot} aria-hidden="true" />
                    </button>
                  </div>

                  {isCustomPlan && (
                    <>
                      <div className={styles.saleFieldRow}>
                        <label className={styles.field}>
                          <span className={styles.fieldLabel}>
                            儲值金額（NT$）
                          </span>
                          <input
                            className={`${styles.input} ${styles.inputRight}`}
                            value={customAmount}
                            onChange={(event) =>
                              setCustomAmount(digitsOnly(event.target.value))
                            }
                            inputMode="numeric"
                            pattern="[0-9]*"
                            placeholder="0"
                            aria-label="自訂儲值金額"
                          />
                        </label>
                        <label className={styles.field}>
                          <span className={styles.fieldLabel}>贈送方式</span>
                          <select
                            className={styles.input}
                            value={customBonusType}
                            onChange={(event) =>
                              setCustomBonusType(
                                event.target.value as TopupBonusType,
                              )
                            }
                            aria-label="自訂贈送方式"
                          >
                            <option value="cash">贈送現金</option>
                            <option value="voucher">贈送商品券</option>
                          </select>
                        </label>
                      </div>
                      <label className={styles.field}>
                        <span className={styles.fieldLabel}>
                          贈送金額（NT$）
                        </span>
                        <input
                          className={`${styles.input} ${styles.inputRight}`}
                          value={customBonus}
                          onChange={(event) =>
                            setCustomBonus(digitsOnly(event.target.value))
                          }
                          inputMode="numeric"
                          pattern="[0-9]*"
                          placeholder="0"
                          aria-label="自訂贈送金額"
                        />
                      </label>
                    </>
                  )}

                  {renderPaymentMethods(topupMethod, setTopupMethod)}
                </>
              )}

              {tab === "course" && (
                <>
                  {courseServices.length === 0 ? (
                    <p className={styles.emptyState}>
                      目前沒有美容護膚課程類的服務，請先到「服務項目」新增後再來購買課程。
                    </p>
                  ) : (
                    <>
                      <label className={styles.field}>
                        <span className={styles.fieldLabel}>課程服務</span>
                        <select
                          className={styles.input}
                          value={courseServiceId}
                          onChange={(event) =>
                            handleServiceChange(event.target.value)
                          }
                        >
                          {courseServices.map((service) => (
                            <option key={service.id} value={service.id}>
                              {service.name}
                              {service.price > 0
                                ? `（NT$ ${service.price.toLocaleString("zh-TW")}）`
                                : ""}
                            </option>
                          ))}
                        </select>
                      </label>

                      <div className={styles.saleFieldRow}>
                        <label className={styles.field}>
                          <span className={styles.fieldLabel}>購買堂數</span>
                          <input
                            className={`${styles.input} ${styles.inputRight}`}
                            value={purchasedSessions}
                            onChange={(event) =>
                              setPurchasedSessions(
                                digitsOnly(event.target.value),
                              )
                            }
                            inputMode="numeric"
                            pattern="[0-9]*"
                            placeholder="10"
                            aria-label="購買堂數"
                          />
                        </label>
                        <label className={styles.field}>
                          <span className={styles.fieldLabel}>贈送堂數</span>
                          <input
                            className={`${styles.input} ${styles.inputRight}`}
                            value={giftSessions}
                            onChange={(event) =>
                              setGiftSessions(digitsOnly(event.target.value))
                            }
                            inputMode="numeric"
                            pattern="[0-9]*"
                            placeholder="1"
                            aria-label="贈送堂數"
                          />
                        </label>
                      </div>

                      <label className={styles.field}>
                        <span className={styles.fieldLabel}>
                          課程單價（NT$／堂）
                        </span>
                        <input
                          className={`${styles.input} ${styles.inputRight}`}
                          value={coursePrice}
                          onChange={(event) =>
                            setCoursePrice(digitsOnly(event.target.value))
                          }
                          inputMode="numeric"
                          pattern="[0-9]*"
                          placeholder="0"
                          aria-label="課程單價"
                        />
                      </label>

                      {renderPaymentMethods(courseMethod, setCourseMethod)}
                    </>
                  )}
                </>
              )}

              {tab === "opening" && (
                <>
                  <p className={styles.sectionHint}>
                    舊客人遷移用：三帳戶分別填寫，不建立收款紀錄，也不計入當日對帳。
                  </p>
                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>儲值金（NT$）</span>
                    <input
                      className={`${styles.input} ${styles.inputRight}`}
                      value={openingStored}
                      onChange={(event) =>
                        setOpeningStored(digitsOnly(event.target.value))
                      }
                      inputMode="numeric"
                      pattern="[0-9]*"
                      placeholder="0"
                      aria-label="期初儲值金"
                    />
                  </label>
                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>商品券（NT$）</span>
                    <input
                      className={`${styles.input} ${styles.inputRight}`}
                      value={openingVoucher}
                      onChange={(event) =>
                        setOpeningVoucher(digitsOnly(event.target.value))
                      }
                      inputMode="numeric"
                      pattern="[0-9]*"
                      placeholder="0"
                      aria-label="期初商品券"
                    />
                  </label>
                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>課程堂數（堂）</span>
                    <input
                      className={`${styles.input} ${styles.inputRight}`}
                      value={openingSessions}
                      onChange={(event) =>
                        setOpeningSessions(digitsOnly(event.target.value))
                      }
                      inputMode="numeric"
                      pattern="[0-9]*"
                      placeholder="0"
                      aria-label="期初課程堂數"
                    />
                  </label>
                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>備註（必填）</span>
                    <input
                      className={styles.input}
                      value={openingNote}
                      onChange={(event) => setOpeningNote(event.target.value)}
                      maxLength={200}
                      placeholder="例如：舊系統餘額轉入"
                    />
                  </label>
                </>
              )}

              {error && (
                <p className={styles.errorBox} role="alert">
                  {error}
                </p>
              )}
            </div>

            <footer className={styles.saleFooter}>
              {tab !== "opening" && (
                <div className={styles.saleTotalRow}>
                  <span>應收</span>
                  <span className={styles.saleTotalAmount}>
                    {formatTwd(collectAmount)}
                  </span>
                </div>
              )}
              <BusyButton
                type="button"
                className={styles.saleConfirm}
                busy={pending}
                disabled={tab === "course" && courseServices.length === 0}
                onClick={handleSubmit}
              >
                {tab === "topup"
                  ? "確認儲值"
                  : tab === "course"
                    ? "確認購課"
                    : "儲存期初餘額"}
              </BusyButton>
            </footer>
          </div>
        </div>
      )}
    </>
  );
}
