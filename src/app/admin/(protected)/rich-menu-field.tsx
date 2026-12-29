"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import BusyButton from "@/components/busy-button";
import {
  RICH_MENU_HEIGHT,
  RICH_MENU_IMAGE_HINT,
  RICH_MENU_MAX_BYTES,
  RICH_MENU_TARGETS,
  RICH_MENU_WIDTH,
} from "@/lib/line-rich-menu";
import {
  getRichMenuBuiltinByColors,
} from "@/lib/rich-menu-builtin";
import type { ThemeColors } from "@/lib/theme";
import {
  restoreBuiltinRichMenuAction,
  uploadAdminRichMenuAction,
} from "./rich-menu-actions";
import styles from "./rich-menu-field.module.css";

export default function RichMenuField({
  colors,
  initialSource,
  initialCustomImageUrl,
  lineConfigured,
}: {
  colors: ThemeColors;
  initialSource: "builtin" | "custom";
  initialCustomImageUrl: string | null;
  lineConfigured: boolean;
}) {
  const [source, setSource] = useState<"builtin" | "custom">(initialSource);
  const [customImageUrl, setCustomImageUrl] = useState<string | null>(
    initialCustomImageUrl,
  );
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedPreview, setSelectedPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState<"upload" | "restore" | null>(null);
  const [message, setMessage] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!selectedPreview) return;
    return () => {
      URL.revokeObjectURL(selectedPreview);
    };
  }, [selectedPreview]);

  const builtin = getRichMenuBuiltinByColors(colors);
  const savedImageUrl =
    source === "custom" && customImageUrl ? customImageUrl : builtin.src;
  const displayImageUrl = selectedPreview ?? savedImageUrl;
  const sourceLabel =
    source === "custom" ? "自訂圖片" : `內建・${builtin.label}`;

  const clearSelected = () => {
    setSelectedFile(null);
    setSelectedPreview(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0] ?? null;
    setMessage(null);
    if (!file) {
      setSelectedFile(null);
      setSelectedPreview(null);
      return;
    }
    if (file.size > RICH_MENU_MAX_BYTES) {
      input.value = "";
      setMessage({ ok: false, text: "圖片檔案超過 1MB 上限，請壓縮後再上傳。" });
      return;
    }
    if (!/^image\/(jpeg|jpg|png)$/i.test(file.type)) {
      input.value = "";
      setMessage({ ok: false, text: "圖片格式僅支援 JPG 或 PNG。" });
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
        setMessage({
          ok: false,
          text: `圖片尺寸需為 ${RICH_MENU_WIDTH}×${RICH_MENU_HEIGHT}（目前 ${dimensions.width}×${dimensions.height}）。`,
        });
        return;
      }
    } catch {
      input.value = "";
      setMessage({
        ok: false,
        text: "無法讀取圖片尺寸，請確認檔案為有效的 JPG 或 PNG。",
      });
      return;
    }
    setSelectedFile(file);
    setSelectedPreview(URL.createObjectURL(file));
  };

  const handleUpload = async () => {
    if (busy) return;
    if (!selectedFile) {
      setMessage({ ok: false, text: "請先選擇要上傳的圖文選單圖片。" });
      return;
    }
    setBusy("upload");
    setMessage(null);
    try {
      const formData = new FormData();
      formData.append("image", selectedFile);
      const result = await uploadAdminRichMenuAction(formData);
      if (!result.ok) {
        setMessage({ ok: false, text: result.error });
        return;
      }
      setSource("custom");
      setCustomImageUrl(result.imageUrl);
      clearSelected();
      setMessage({ ok: true, text: result.message });
    } catch {
      setMessage({
        ok: false,
        text: "上傳圖文選單失敗，請檢查網路後再試。",
      });
    } finally {
      setBusy(null);
    }
  };

  const handleRestore = async () => {
    if (busy) return;
    setBusy("restore");
    setMessage(null);
    try {
      const result = await restoreBuiltinRichMenuAction();
      if (!result.ok) {
        setMessage({ ok: false, text: result.error });
        return;
      }
      setSource("builtin");
      setCustomImageUrl(null);
      clearSelected();
      setMessage({ ok: true, text: result.message });
    } catch {
      setMessage({
        ok: false,
        text: "套用內建圖文選單失敗，請檢查網路後再試。",
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className={styles.field}>
      <p className={styles.hint}>
        LINE 官方帳號選單使用 2500×1686 圖文選單，七區固定座標（
        {RICH_MENU_TARGETS.map((target) => target.label).join("／")}
        ）。系統會自動使用已儲存的 LINE 連線資料上傳，店家不需填寫
        Token；改主題配色並儲存後，內建圖文選單會自動換成對應配色。官帳
        目前沒有選單或想重新套用時，直接按「套用內建圖文選單」即可依目前
        配色上傳。
      </p>

      <div className={styles.previewCard}>
        <div className={styles.previewFrame}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={displayImageUrl}
            alt="目前圖文選單預覽"
            className={styles.previewImage}
          />
          {selectedFile && selectedPreview && (
            <div
              className={styles.zoneOverlay}
              aria-label="七區切割比例預覽"
            >
              {RICH_MENU_TARGETS.map((target) => (
                <div
                  key={target.key}
                  className={styles.zoneBox}
                  style={{
                    left: `${(target.bounds.x / RICH_MENU_WIDTH) * 100}%`,
                    top: `${(target.bounds.y / RICH_MENU_HEIGHT) * 100}%`,
                    width: `${(target.bounds.width / RICH_MENU_WIDTH) * 100}%`,
                    height: `${(target.bounds.height / RICH_MENU_HEIGHT) * 100}%`,
                  }}
                >
                  <span className={styles.zoneName}>{target.label}</span>
                  <span className={styles.zoneCoord}>
                    {target.bounds.x},{target.bounds.y}
                  </span>
                </div>
              ))}
            </div>
          )}
          <span
            className={
              source === "custom" ? styles.badgeCustom : styles.badgeBuiltin
            }
          >
            {selectedFile ? "待上傳預覽" : `目前：${sourceLabel}`}
          </span>
        </div>
        <p className={styles.overlayNote}>
          目前只能用這種七區切割比例，左作品牆大塊加右六格，尺寸
          2500×1686，未來會開放更多比例。請照虛線位置設計，文字圖示不要跨區。
        </p>
        <div className={styles.previewMeta}>
          <span>{RICH_MENU_IMAGE_HINT}</span>
          <span>
            {source === "custom"
              ? "目前使用自訂圖片；改配色不會覆蓋，按「套用內建圖文選單」才換回內建。"
              : "目前使用內建圖；會跟隨主題配色（奶茶可可／鼠尾草綠／乾燥玫瑰／霧藍灰）。"}
          </span>
        </div>
      </div>

      {!lineConfigured && (
        <p className={styles.warning} role="status">
          此店家尚未完成 LINE 連線設定，需由平台管理員設定後才能上傳到 LINE。
        </p>
      )}

      <div className={styles.actions}>
        <label
          className={
            busy || !lineConfigured
              ? `${styles.pickButton} ${styles.buttonDisabled}`
              : styles.pickButton
          }
        >
          <span>{selectedFile ? "重新選擇圖片" : "選擇自己的圖"}</span>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png"
            onChange={handleFileChange}
            disabled={busy !== null || !lineConfigured}
            className={styles.fileInput}
          />
        </label>
        {selectedFile && (
          <>
            <BusyButton
              type="button"
              className={styles.uploadButton}
              busy={busy === "upload"}
              disabled={busy !== null || !lineConfigured}
              onClick={handleUpload}
            >
              確認上傳並套用
            </BusyButton>
            <button
              type="button"
              className={styles.cancelButton}
              disabled={busy !== null}
              onClick={clearSelected}
            >
              取消重選
            </button>
          </>
        )}
        <BusyButton
          type="button"
          className={styles.restoreButton}
          busy={busy === "restore"}
          disabled={busy !== null}
          onClick={handleRestore}
        >
          套用內建圖文選單
        </BusyButton>
      </div>

      {selectedFile && (
        <p className={styles.fileMeta}>
          已選擇：{selectedFile.name}（{Math.max(1, Math.round(selectedFile.size / 1024))} KB）
        </p>
      )}
      {message && (
        <p
          className={message.ok ? styles.success : styles.error}
          role={message.ok ? "status" : "alert"}
        >
          {message.text}
        </p>
      )}
    </div>
  );
}
