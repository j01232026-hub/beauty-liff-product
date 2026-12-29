// 部署切換、Chunk 載入失敗或 Server Action 版本不一致時，瀏覽器端常收到沒有 digest 的錯誤；
// 這類錯誤只要重新載入即可取得最新建置，因此自動重試一次，避免直接落到「This page couldn't load」。
const STALE_ERROR_PATTERN =
  /Failed to find Server Action|Server Reference ID|Loading chunk|ChunkLoadError|dynamically imported module|Importing a module script failed|Failed to fetch|NetworkError|Load failed|Unexpected token|invalid response|Failed to load resource|An error occurred in the Server Components render|connection closed|This page couldn|Load failed|aborted/i;

export type ErrorDiagnostic = {
  name: string;
  message: string;
  digest: string | null;
};

export function readErrorDiagnostic(error: unknown): ErrorDiagnostic {
  if (error instanceof Error) {
    const digest =
      "digest" in error && typeof error.digest === "string"
        ? error.digest
        : null;
    return {
      name: error.name || "Error",
      message: error.message || "",
      digest,
    };
  }
  return {
    name: typeof error,
    message: typeof error === "string" ? error : String(error ?? ""),
    digest: null,
  };
}

export function isStaleClientError(error: unknown): boolean {
  const diagnostic = readErrorDiagnostic(error);
  const text = `${diagnostic.name} ${diagnostic.message} ${diagnostic.digest ?? ""}`;
  return STALE_ERROR_PATTERN.test(text);
}

// 同一路徑 30 秒內只自動重載一次，避免真正的渲染錯誤造成無限重整。
export function autoReloadForStaleError(error: unknown, scope: string): boolean {
  if (typeof window === "undefined") return false;
  if (!isStaleClientError(error)) return false;
  try {
    const key = `nuna-error-reload:${scope}:${window.location.pathname}`;
    const last = Number(window.sessionStorage.getItem(key) ?? 0);
    if (Number.isFinite(last) && Date.now() - last < 30_000) return false;
    window.sessionStorage.setItem(key, String(Date.now()));
    window.location.reload();
    return true;
  } catch {
    window.location.reload();
    return true;
  }
}
