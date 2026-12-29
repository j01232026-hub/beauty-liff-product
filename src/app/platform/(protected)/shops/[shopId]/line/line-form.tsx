"use client";

import {
  useActionState,
  useEffect,
  useState,
  type ChangeEvent,
} from "react";
import { useRouter } from "next/navigation";
import BusyButton from "@/components/busy-button";
import {
  RICH_MENU_HEIGHT,
  RICH_MENU_IMAGE_HINT,
  RICH_MENU_MAX_BYTES,
  RICH_MENU_TARGETS,
  RICH_MENU_WIDTH,
} from "@/lib/line-rich-menu";
import {
  updatePlatformShopLineAction,
  type PlatformLineState,
} from "@/app/platform/line-actions";
import WebhookUrlBox from "@/app/platform/(protected)/webhook-url-box";
import styles from "@/app/platform/platform.module.css";

type LineConnectionInitial = {
  oaId: string;
  tokenMask: string;
  configured: boolean;
  migrationMissing: boolean;
};

const INITIAL_STATE: PlatformLineState = { error: null, success: null };

export default function PlatformLineForm({
  shopId,
  shopName,
  webhookUrl,
  initial,
}: {
  shopId: string;
  shopName: string;
  webhookUrl: string;
  initial: LineConnectionInitial;
}) {
  const router = useRouter();
  const [state, action, pending] = useActionState(
    updatePlatformShopLineAction,
    INITIAL_STATE,
  );
  const [oaId, setOaId] = useState(initial.oaId);
  const [token, setToken] = useState("");
  const [testPending, setTestPending] = useState(false);
  const [testResult, setTestResult] = useState<{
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

  useEffect(() => {
    if (!richMenuPreview) return;
    return () => {
      URL.revokeObjectURL(richMenuPreview);
    };
  }, [richMenuPreview]);

  useEffect(() => {
    if (state.success) router.refresh();
  }, [state.success, router]);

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
    if (!initial.configured || !oaId.trim()) {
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
      formData.append("shopId", shopId);
      formData.append("image", richMenuFile);
      const response = await fetch("/api/platform/line-connection/rich-menu", {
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

  const handleTest = async () => {
    if (testPending) return;
    setTestPending(true);
    setTestResult(null);
    try {
      const response = await fetch("/api/platform/line-connection/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shopId, token }),
      });
      const data = (await response.json().catch(() => null)) as
        | { ok: true; displayName: string; basicId?: string }
        | { ok: false; error?: string }
        | null;
      if (!response.ok || !data || !data.ok) {
        setTestResult({
          ok: false,
          message:
            data && "error" in data && data.error
              ? data.error
              : "測試連線失敗，請稍後再試。",
        });
        return;
      }
      const basicId = data.basicId ? `（${data.basicId}）` : "";
      setTestResult({
        ok: true,
        message: `測試連線成功：${data.displayName}${basicId}`,
      });
    } catch {
      setTestResult({
        ok: false,
        message: "測試連線失敗，請檢查網路後再試。",
      });
    } finally {
      setTestPending(false);
    }
  };

  return (
    <form action={action} className={`${styles.formCard} ${styles.lineForm}`}>
      <input type="hidden" name="shopId" value={shopId} />
      <div className={styles.lineHead}>
        <div>
          <h2 className={`${styles.formTitle} ${styles.serif}`}>
            {shopName} 官方帳號
          </h2>
          <p className={styles.formHint}>
            設定官方帳號 ID 與 Messaging API Access Token；客人端「先諮詢」會開啟 LINE
            官方帳號並帶入預填訊息。LINE 連線只由平台最高管理員管理。
          </p>
        </div>
        <span
          className={initial.configured ? styles.badgeOn : styles.badgeOff}
        >
          {initial.configured ? "Token 已設定" : "Token 未設定"}
        </span>
      </div>

      <WebhookUrlBox url={webhookUrl} />

      {initial.migrationMissing && (
        <p className={styles.formError} role="alert">
          尚未套用 LINE 連線 migration（20261223_0030_line_connection.sql），儲存後才會生效。
        </p>
      )}

      <label className={styles.field}>
        <span>官方帳號 ID（@開頭）</span>
        <input
          name="line_oa_id"
          value={oaId}
          onChange={(event) => {
            setOaId(event.target.value);
            setTestResult(null);
          }}
          className={styles.fieldInput}
          maxLength={80}
          placeholder="例如 @nuna_beauty"
          autoComplete="off"
          spellCheck={false}
          required
        />
      </label>

      <label className={styles.field}>
        <span className={styles.lineTokenLabelRow}>
          <span>Messaging API Access Token</span>
          <span className={styles.lineTokenHint}>
            {initial.configured ? "留空表示不變更" : "尚未設定，請輸入 Token"}
          </span>
        </span>
        <input
          name="line_messaging_token"
          type="password"
          value={token}
          onChange={(event) => {
            setToken(event.target.value);
            setTestResult(null);
          }}
          className={styles.fieldInput}
          maxLength={500}
          placeholder={
            initial.tokenMask
              ? initial.tokenMask
              : initial.configured
                ? "已設定（無法顯示末碼，建議重新輸入）"
                : "請輸入 Messaging API Access Token"
          }
          autoComplete="new-password"
          spellCheck={false}
        />
      </label>
      <p className={styles.secretNote}>
        Token 以 AES-256-GCM 加密儲存，只顯示末碼，頁面原始碼與單店後台都看不到完整
        Token。
      </p>

      {state.error && (
        <p className={styles.formError} role="alert">
          {state.error}
        </p>
      )}
      {state.success && (
        <p className={styles.notice} role="status">
          {state.success}
        </p>
      )}

      <div className={styles.lineActions}>
        <BusyButton
          type="submit"
          className={styles.primaryButton}
          busy={pending}
          busyText="儲存中…"
        >
          儲存 LINE 連線
        </BusyButton>
        <BusyButton
          type="button"
          className={styles.secondaryButton}
          busy={testPending}
          busyText="測試中…"
          onClick={() => void handleTest()}
        >
          測試連線
        </BusyButton>
      </div>
      {testResult && (
        <p
          className={testResult.ok ? styles.notice : styles.formError}
          role={testResult.ok ? "status" : "alert"}
        >
          {testResult.message}
        </p>
      )}

      <div className={styles.lineDivider} />

      <section className={styles.richMenuCard} aria-label="上傳圖文選單">
        <div className={styles.lineHead}>
          <h3 className={`${styles.formTitle} ${styles.serif}`}>
            上傳圖文選單
          </h3>
          <span className={styles.richMenuBadge}>2500×1686</span>
        </div>
        <p className={styles.formHint}>
          上傳 JPG／PNG（≤1MB）。系統會用已儲存的 Access Token
          先刪除舊選單，再建立新選單、上傳圖片並設為預設。若剛修改官方帳號 ID 或
          Token，請先按「儲存 LINE 連線」。
        </p>
        <div className={styles.richMenuGuideWrap}>
          {richMenuPreview && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={richMenuPreview}
              alt="圖文選單預覽"
              className={styles.richMenuGuideImage}
            />
          )}
          <div className={styles.richMenuZones}>
            {RICH_MENU_TARGETS.map((target) => (
              <div
                key={target.key}
                className={`${styles.richMenuZone} ${
                  richMenuPreview ? styles.richMenuZoneOnImage : ""
                }`}
                style={{
                  left: `${(target.bounds.x / RICH_MENU_WIDTH) * 100}%`,
                  top: `${(target.bounds.y / RICH_MENU_HEIGHT) * 100}%`,
                  width: `${(target.bounds.width / RICH_MENU_WIDTH) * 100}%`,
                  height: `${(target.bounds.height / RICH_MENU_HEIGHT) * 100}%`,
                }}
              >
                <span className={styles.richMenuZoneLabel}>
                  {target.label}
                </span>
                <span className={styles.richMenuZoneCoord}>
                  {target.bounds.x},{target.bounds.y}
                </span>
              </div>
            ))}
          </div>
        </div>
        <div className={styles.richMenuCoordHeader}>
          <span className={styles.richMenuCoordTitle}>七區固定座標</span>
          <span className={styles.richMenuCoordHint}>
            以 2500×1686 原圖左上角為原點
          </span>
        </div>
        <ul className={styles.richMenuCoordList}>
          {RICH_MENU_TARGETS.map((target) => (
            <li key={target.key} className={styles.richMenuCoordItem}>
              <span className={styles.richMenuCoordName}>{target.label}</span>
              <code className={styles.richMenuCoordValue}>
                x {target.bounds.x} · y {target.bounds.y} · w{" "}
                {target.bounds.width} · h {target.bounds.height}
              </code>
            </li>
          ))}
        </ul>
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
              : RICH_MENU_IMAGE_HINT}
          </span>
        </label>
        <div className={styles.lineActions}>
          <BusyButton
            type="button"
            className={styles.primaryButton}
            busy={richMenuUploading}
            busyText="上傳中…"
            onClick={() => void handleRichMenuUpload()}
          >
            上傳圖文選單
          </BusyButton>
        </div>
        {richMenuResult && (
          <p
            className={
              richMenuResult.ok ? styles.notice : styles.formError
            }
            role={richMenuResult.ok ? "status" : "alert"}
          >
            {richMenuResult.message}
          </p>
        )}
      </section>
    </form>
  );
}
