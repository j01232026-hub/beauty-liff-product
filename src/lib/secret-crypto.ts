import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";

// 金鑰只存後端加密使用；不可在任何 client component 匯入本檔
function deriveKey(): Buffer {
  const raw =
    process.env.ECPAY_CREDENTIALS_KEY?.trim() ||
    process.env.SETTINGS_ENCRYPTION_KEY?.trim() ||
    process.env.ADMIN_SESSION_SECRET?.trim();
  if (!raw) {
    throw new Error("缺少伺服器加密金鑰設定");
  }
  return createHash("sha256").update(raw, "utf8").digest();
}

/** AES-256-GCM 加密，格式：v1.<iv>.<tag>.<ciphertext>（base64url） */
export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", deriveKey(), iv);
  const encrypted = Buffer.concat([
    cipher.update(plain, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    "v1",
    iv.toString("base64url"),
    tag.toString("base64url"),
    encrypted.toString("base64url"),
  ].join(".");
}

/** 解密失敗回傳 null（不拋出、不記錄原始密文） */
export function decryptSecret(stored: string | null | undefined): string | null {
  if (!stored) return null;
  const parts = stored.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") return null;
  try {
    const iv = Buffer.from(parts[1], "base64url");
    const tag = Buffer.from(parts[2], "base64url");
    const ciphertext = Buffer.from(parts[3], "base64url");
    const decipher = createDecipheriv("aes-256-gcm", deriveKey(), iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");
    return plain;
  } catch {
    return null;
  }
}

/** 只顯示末碼的遮罩字串（例如 ••••••••••••9） */
export function maskSecret(plain: string | null | undefined): string {
  if (!plain) return "";
  const chars = Array.from(plain);
  const last = chars[chars.length - 1] ?? "";
  return `${"•".repeat(12)}${last}`;
}
