"use client";

import { useActionState, useState, type MouseEvent } from "react";
import ServiceImageField from "../service-image-field";
import type { ServiceFormState } from "./form-state";
import styles from "./service-form.module.css";

export type CategoryOption = {
  id: string;
  label: string;
  is_active?: boolean;
};

export type CategoryOptionGroup = {
  id: string;
  name: string;
  is_active?: boolean;
  options: CategoryOption[];
};

export type EditableService = {
  id: string;
  name: string;
  description: string;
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
  aftercare_text: string;
  sort_order: number | null;
  image_url: string | null;
};

type ServiceFormProps = {
  mode: "create" | "edit";
  service: EditableService;
  categoryGroups: CategoryOptionGroup[];
  categoryPath: string;
  lockCategory?: boolean;
  returnCategory: string;
  saveAction: (
    prevState: ServiceFormState,
    formData: FormData,
  ) => Promise<ServiceFormState>;
  deleteAction?: (formData: FormData) => Promise<void>;
};

const PRICE_TYPE_OPTIONS = [
  { value: "fixed", label: "固定價格" },
  { value: "dual", label: "雙價（Lady／Man）" },
  { value: "starting", label: "起價" },
  { value: "range", label: "價格區間" },
  { value: "trial", label: "原價／體驗價" },
  { value: "quote", label: "諮詢報價" },
];

function toInputValue(value: number | null): string {
  return value === null || value === undefined ? "" : String(value);
}

function PriceField({
  label,
  name,
  value,
  onChange,
}: {
  label: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className={styles.priceField}>
      <span className={styles.fieldLabel}>{label}</span>
      <input
        type="number"
        inputMode="numeric"
        min={0}
        step={1}
        name={name}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={styles.priceInput}
        placeholder="0"
        required
      />
      <span className={styles.priceUnit}>新台幣元</span>
    </label>
  );
}

function SwitchControl({
  name,
  defaultChecked,
}: {
  name: string;
  defaultChecked: boolean;
}) {
  return (
    <span className={styles.switchControl}>
      <input type="hidden" name={name} value="false" />
      <input
        type="checkbox"
        name={name}
        value="true"
        defaultChecked={defaultChecked}
        className={styles.switchInput}
      />
      <span className={styles.switchTrack} aria-hidden="true">
        <span className={styles.switchKnob} />
      </span>
    </span>
  );
}

function SwitchRow({
  label,
  hint,
  name,
  defaultChecked,
}: {
  label: string;
  hint?: string;
  name: string;
  defaultChecked: boolean;
}) {
  return (
    <label className={styles.switchRow}>
      <span className={styles.switchText}>
        <span className={styles.switchLabel}>{label}</span>
        {hint && <span className={styles.switchHint}>{hint}</span>}
      </span>
      <SwitchControl name={name} defaultChecked={defaultChecked} />
    </label>
  );
}

export default function ServiceForm({
  mode,
  service,
  categoryGroups,
  categoryPath,
  lockCategory = false,
  returnCategory,
  saveAction,
  deleteAction,
}: ServiceFormProps) {
  const [state, formAction, pending] = useActionState(saveAction, {});
  const [dirty, setDirty] = useState(false);

  const [priceType, setPriceType] = useState(service.price_type);
  const [price, setPrice] = useState(toInputValue(service.price));
  const [priceMale, setPriceMale] = useState(toInputValue(service.price_male));
  const [priceMax, setPriceMax] = useState(toInputValue(service.price_max));
  const [trialPrice, setTrialPrice] = useState(
    toInputValue(service.trial_price),
  );
  const [duration, setDuration] = useState(service.duration_minutes);

  const markDirty = () => setDirty(true);

  const handleDeleteClick = (
    event: MouseEvent<HTMLButtonElement>,
    serviceName: string,
  ) => {
    const confirmed = window.confirm(
      `確定要刪除服務「${serviceName}」嗎？\n刪除後無法復原，若只是暫時不上架，建議先將「啟用」關閉。`,
    );
    if (!confirmed) {
      event.preventDefault();
    }
  };

  return (
    <div className={styles.formLayout}>
      <form
        action={formAction}
        className={styles.form}
        onChange={markDirty}
        onInput={markDirty}
      >
        {mode === "edit" && (
          <input type="hidden" name="serviceId" value={service.id} />
        )}
        <input type="hidden" name="returnCategory" value={returnCategory} />

        <section className={styles.card}>
          <h2 className={styles.sectionTitle}>基本資料</h2>
          <div className={styles.fieldGroup}>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>名稱</span>
              <input
                name="name"
                defaultValue={service.name}
                className={styles.input}
                required
                maxLength={120}
                placeholder="請輸入服務名稱"
              />
            </label>

            <label className={styles.field}>
              <span className={styles.fieldLabel}>說明</span>
              <textarea
                name="description"
                defaultValue={service.description}
                className={styles.textarea}
                rows={3}
                placeholder="可留空"
              />
            </label>

            <div className={styles.field}>
              <span className={styles.fieldLabel}>所屬分類</span>
              {lockCategory ? (
                <>
                  <input
                    type="hidden"
                    name="category_id"
                    value={service.category_id}
                  />
                  <div className={styles.categoryLockedBox}>
                    {categoryPath || "未分類"}
                  </div>
                  <span className={styles.fieldHint}>
                    新增的服務會自動歸到這個分類，不需要再選擇。
                  </span>
                </>
              ) : (
                <>
                  {categoryPath && (
                    <p className={styles.currentCategoryPath}>
                      目前：{categoryPath}
                    </p>
                  )}
                  <select
                    name="category_id"
                    defaultValue={service.category_id}
                    className={styles.input}
                    required
                  >
                    <option value="" disabled>
                      請選擇分類
                    </option>
                    {categoryGroups.map((group) => (
                      <optgroup
                        key={group.id}
                        label={
                          group.is_active === false
                            ? `${group.name}（已停用）`
                            : group.name
                        }
                      >
                        {group.options.map((option) => (
                          <option key={option.id} value={option.id}>
                            {option.label}
                            {option.is_active === false ? "（已停用）" : ""}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  <span className={styles.fieldHint}>
                    可改選其他大分類下的次分類搬移；儲存後只更新歸屬，其他欄位不變。
                  </span>
                </>
              )}
            </div>
          </div>
        </section>

        <section className={styles.card}>
          <h2 className={styles.sectionTitle}>價格與時長</h2>

          <input type="hidden" name="price_type" value={priceType} />
          <div className={styles.field}>
            <span className={styles.fieldLabel}>價格類型</span>
            <div
              className={styles.typeGrid}
              role="group"
              aria-label="價格類型"
            >
              {PRICE_TYPE_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={priceType === option.value}
                  className={
                    priceType === option.value
                      ? styles.typeButtonActive
                      : styles.typeButton
                  }
                  onClick={() => {
                    setPriceType(option.value);
                    markDirty();
                  }}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          <div className={styles.priceDurationGrid}>
            <div className={styles.priceColumn}>
              {priceType === "quote" ? (
                <p className={styles.quoteNote}>
                  此類型不需填寫金額，將顯示為「諮詢報價」。
                </p>
              ) : (
                <>
                  {priceType === "fixed" && (
                    <PriceField
                      label="金額"
                      name="price"
                      value={price}
                      onChange={setPrice}
                    />
                  )}
                  {priceType === "dual" && (
                    <>
                      <PriceField
                        label="Lady 價格"
                        name="price"
                        value={price}
                        onChange={setPrice}
                      />
                      <PriceField
                        label="Man 價格"
                        name="price_male"
                        value={priceMale}
                        onChange={setPriceMale}
                      />
                    </>
                  )}
                  {priceType === "starting" && (
                    <PriceField
                      label="起價"
                      name="price"
                      value={price}
                      onChange={setPrice}
                    />
                  )}
                  {priceType === "range" && (
                    <>
                      <PriceField
                        label="最低價格"
                        name="price"
                        value={price}
                        onChange={setPrice}
                      />
                      <PriceField
                        label="最高價格"
                        name="price_max"
                        value={priceMax}
                        onChange={setPriceMax}
                      />
                    </>
                  )}
                  {priceType === "trial" && (
                    <>
                      <PriceField
                        label="原價"
                        name="price"
                        value={price}
                        onChange={setPrice}
                      />
                      <PriceField
                        label="體驗價"
                        name="trial_price"
                        value={trialPrice}
                        onChange={setTrialPrice}
                      />
                    </>
                  )}
                </>
              )}
            </div>

            <div className={styles.durationColumn}>
              <div className={styles.field}>
                <span className={styles.fieldLabel}>時長</span>
                <div className={styles.stepper}>
                  <button
                    type="button"
                    className={styles.stepButton}
                    onClick={() => {
                      setDuration((value) => Math.max(30, value - 30));
                      markDirty();
                    }}
                    disabled={duration <= 30}
                    aria-label="減少 30 分鐘"
                  >
                    −
                  </button>
                  <span className={styles.stepValue}>{duration} 分鐘</span>
                  <button
                    type="button"
                    className={styles.stepButton}
                    onClick={() => {
                      setDuration((value) => value + 30);
                      markDirty();
                    }}
                    aria-label="增加 30 分鐘"
                  >
                    ＋
                  </button>
                  <input
                    type="hidden"
                    name="duration_minutes"
                    value={duration}
                  />
                </div>
              </div>
            </div>
          </div>

          <label className={styles.field}>
            <span className={styles.fieldLabel}>訂金（可留空）</span>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              name="deposit_amount"
              defaultValue={toInputValue(service.deposit_amount)}
              className={styles.input}
              placeholder="不收取請留空"
            />
          </label>
        </section>

        <section className={styles.card}>
          <h2 className={styles.sectionTitle}>預約與諮詢</h2>
          <p className={styles.sectionHint}>
            兩個開關彼此獨立，可同時開啟，不會互相排斥。
          </p>
          <div className={styles.switchList}>
            <SwitchRow
              label="開放線上預約"
              hint="客人可選美容師與時段"
              name="is_bookable"
              defaultChecked={service.is_bookable}
            />
            <SwitchRow
              label="開放先諮詢"
              hint="客人可先透過 LINE 詢問"
              name="consult_first"
              defaultChecked={service.consult_first}
            />
          </div>
        </section>

        <section className={styles.card}>
          <h2 className={styles.sectionTitle}>顯示狀態</h2>
          <div className={styles.switchList}>
            <SwitchRow
              label="客人端顯示"
              name="is_displayed"
              defaultChecked={service.is_displayed}
            />
            <SwitchRow
              label="啟用項目"
              name="is_active"
              defaultChecked={service.is_active}
            />
          </div>
        </section>

        <section className={styles.card}>
          <h2 className={styles.sectionTitle}>主圖</h2>
          <ServiceImageField
            key={service.id || "new"}
            initialUrl={service.image_url}
            onChange={markDirty}
            hideLabel
          />
        </section>

        <section className={styles.card}>
          <h2 className={styles.sectionTitle}>售後與說明</h2>
          <div className={styles.twoColumnGrid}>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>售後天數（可留空）</span>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                step={1}
                name="aftercare_days"
                defaultValue={toInputValue(service.aftercare_days)}
                className={styles.input}
                placeholder="例如 90"
              />
            </label>

            <label className={styles.field}>
              <span className={styles.fieldLabel}>排序值</span>
              <input
                type="number"
                inputMode="numeric"
                step={1}
                name="sort_order"
                defaultValue={toInputValue(service.sort_order)}
                className={styles.input}
                placeholder={
                  mode === "create" ? "留空排在分類最後" : undefined
                }
              />
            </label>
          </div>

          <label className={styles.field}>
            <span className={styles.fieldLabel}>售後說明</span>
            <textarea
              name="aftercare_text"
              defaultValue={service.aftercare_text}
              className={styles.textarea}
              rows={3}
              placeholder="可留空，例如：含三個月內免費補色乙次"
            />
          </label>
        </section>

        <div className={styles.saveBar}>
          <div className={styles.saveBarInner}>
            {state.error && (
              <p className={styles.formError} role="alert">
                {state.error}
              </p>
            )}
            {!dirty && !pending && (
              <p className={styles.saveHint}>修改任何欄位後即可儲存</p>
            )}
            <button
              type="submit"
              className={styles.saveButton}
              disabled={pending || !dirty}
            >
              {pending
                ? "儲存中…"
                : mode === "create"
                  ? "新增服務"
                  : "儲存變更"}
            </button>
          </div>
        </div>
      </form>

      {mode === "edit" && deleteAction && (
        <form action={deleteAction} className={styles.deleteForm}>
          <input type="hidden" name="serviceId" value={service.id} />
          <input type="hidden" name="returnCategory" value={returnCategory} />
          <span className={styles.deleteTitle}>刪除服務</span>
          <button
            type="submit"
            className={styles.deleteButton}
            onClick={(event) => handleDeleteClick(event, service.name)}
          >
            刪除此服務
          </button>
          <p className={styles.deleteHint}>
            刪除後無法復原，若只是暫時不上架建議先停用。
          </p>
        </form>
      )}
    </div>
  );
}
