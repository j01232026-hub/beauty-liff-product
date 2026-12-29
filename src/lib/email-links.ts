// 全站信件連結的唯一組裝來源。
// 正式／預覽環境一律讀 NEXT_PUBLIC_APP_URL；只有 development 未設定時才允許 localhost。
const DEV_FALLBACK_APP_URL = "http://localhost:3000";
const GOOGLE_MAPS_SEARCH_URL = "https://www.google.com/maps/search/";

export type AppBaseUrlResult =
  | { ok: true; baseUrl: string; source: "env" | "development-default" }
  | { ok: false; error: string };

export class EmailLinkConfigError extends Error {
  readonly code = "EMAIL_APP_URL_CONFIG";
  constructor(message: string) {
    super(message);
    this.name = "EmailLinkConfigError";
  }
}

export function isEmailLinkConfigError(
  error: unknown,
): error is EmailLinkConfigError {
  return error instanceof EmailLinkConfigError;
}

function isLocalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host === "[::1]" ||
    host.endsWith(".localhost")
  );
}

export function resolveAppBaseUrl(): AppBaseUrlResult {
  const isDevelopment = process.env.NODE_ENV === "development";
  const raw = process.env.NEXT_PUBLIC_APP_URL?.trim() ?? "";

  if (!raw) {
    if (isDevelopment) {
      return {
        ok: true,
        baseUrl: DEV_FALLBACK_APP_URL,
        source: "development-default",
      };
    }
    return {
      ok: false,
      error:
        "正式環境未設定 NEXT_PUBLIC_APP_URL，為避免寄出 localhost 或無效連結，通知保留 pending 待設定後重試。",
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return {
      ok: false,
      error:
        "NEXT_PUBLIC_APP_URL 不是有效網址，為避免寄出壞連結，通知保留 pending 待修正後重試。",
    };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return {
      ok: false,
      error:
        "NEXT_PUBLIC_APP_URL 必須使用 http 或 https，通知保留 pending 待修正後重試。",
    };
  }
  if (parsed.username || parsed.password) {
    return {
      ok: false,
      error:
        "NEXT_PUBLIC_APP_URL 不可包含帳號密碼，通知保留 pending 待修正後重試。",
    };
  }
  if (parsed.search || parsed.hash) {
    return {
      ok: false,
      error:
        "NEXT_PUBLIC_APP_URL 不可包含 query 或 hash，通知保留 pending 待修正後重試。",
    };
  }
  if (!isDevelopment && isLocalHostname(parsed.hostname)) {
    return {
      ok: false,
      error:
        "正式環境的 NEXT_PUBLIC_APP_URL 不可指向 localhost，通知保留 pending 待修正後重試。",
    };
  }

  const basePath = parsed.pathname.replace(/\/+$/, "");
  return {
    ok: true,
    baseUrl: `${parsed.origin}${basePath}`,
    source: "env",
  };
}

export type EmailLinks = {
  baseUrl: string;
  myBookings: string;
  services: string;
  bookingIcs: (appointmentId: string) => string;
  bookingSuccess: (appointmentId: string) => string;
  waitlistClaim: (claimToken: string) => string;
  googleMaps: (address: string) => string;
};

export function getEmailLinks(shopId?: string): EmailLinks {
  const resolved = resolveAppBaseUrl();
  if (!resolved.ok) throw new EmailLinkConfigError(resolved.error);
  const base = resolved.baseUrl;
  const link = (path: string): string => {
    if (!path.startsWith("/")) {
      throw new EmailLinkConfigError("信件連結路徑必須以 / 開頭。");
    }
    const url = new URL(`${base}${path}`);
    const normalizedShopId = shopId?.trim();
    if (normalizedShopId) {
      url.searchParams.set("shop", normalizedShopId);
    }
    return url.toString();
  };
  return {
    baseUrl: base,
    myBookings: link("/my-bookings"),
    services: link("/services"),
    bookingIcs: (appointmentId: string) =>
      link(`/api/bookings/${encodeURIComponent(appointmentId)}/ics`),
    bookingSuccess: (appointmentId: string) =>
      link(`/book/success/${encodeURIComponent(appointmentId)}`),
    waitlistClaim: (claimToken: string) =>
      link(`/waitlist/claim/${encodeURIComponent(claimToken)}`),
    googleMaps: (address: string) =>
      `${GOOGLE_MAPS_SEARCH_URL}?api=1&query=${encodeURIComponent(address)}`,
  };
}

// 舊版候補通知 payload 只存了 claimUrl（可能是舊環境產生的 localhost），
// 寄送時只抽出 token，再用目前環境的正式網址重新組裝。
export function extractWaitlistClaimToken(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed, "https://placeholder.invalid");
    const match = /^\/waitlist\/claim\/([^/]+)\/?$/.exec(parsed.pathname);
    return match ? decodeURIComponent(match[1]) : "";
  } catch {
    return "";
  }
}
