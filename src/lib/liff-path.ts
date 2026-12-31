// 解析 LIFF 初次轉導帶回的 liff.state（例如 /services、services?x=1、%2Fservices），
// 還原成站內路徑；僅接受同源相對路徑，避免 open redirect。
export function parseLiffStatePath(state: string | null | undefined): string | null {
  let raw = String(state ?? "").trim();
  if (!raw) return null;
  if (/^%2f/i.test(raw)) {
    try {
      raw = decodeURIComponent(raw);
    } catch {
      return null;
    }
  }
  if (
    !raw ||
    raw.startsWith("//") ||
    /^[a-z][a-z0-9+.-]*:/i.test(raw)
  ) {
    return null;
  }
  const candidate =
    raw.startsWith("/") || raw.startsWith("?") || raw.startsWith("#")
      ? raw
      : `/${raw}`;
  try {
    const url = new URL(candidate, "https://liff.local");
    if (url.origin !== "https://liff.local") return null;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

export function buildLiffStateTargetUrl(
  state: string | null | undefined,
  origin: string,
): string | null {
  const path = parseLiffStatePath(state);
  if (!path) return null;
  try {
    const base = new URL(origin);
    const target = new URL(path, base.origin);
    if (target.origin !== base.origin) return null;
    return target.href;
  } catch {
    return null;
  }
}

// 產生店家 LIFF App 的入口網址（https://liff.line.me/{liffId}/...）。
export function buildShopLiffAppUrl(
  liffId: string,
  pathAndQuery: string,
): string {
  const id = String(liffId ?? "").trim();
  if (!id) return "";
  const rawPath = String(pathAndQuery ?? "").trim();
  const path = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;
  return `https://liff.line.me/${encodeURIComponent(id)}${path}`;
}
