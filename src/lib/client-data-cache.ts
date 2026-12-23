// 客人端共用資料快取（module 層，只在瀏覽器存活；整頁重新載入或登入／登出時清除）。
// 目的：底部導覽以 client 路由切換時可同步取得常用資料，避免重複請 API 與骨架閃爍。
export const CLIENT_CACHE_KEYS = {
  customerFrame: "customer-frame",
  homeData: "home-data",
  homeMe: "home-me",
  servicesCatalog: "services-catalog",
  products: "products",
  me: "me",
  meCenter: "me-center",
  myBookings: "my-bookings",
} as const;

type CacheEntry = {
  data?: unknown;
  at: number;
  promise?: Promise<unknown>;
};

const store = new Map<string, CacheEntry>();
// 每次寫入／強制刷新都會遞增版本；較舊的 in-flight 回應不可覆蓋較新的樂觀更新。
const versions = new Map<string, number>();

function bumpVersion(key: string): number {
  const next = (versions.get(key) ?? 0) + 1;
  versions.set(key, next);
  return next;
}

export function peekCachedData<T>(key: string): T | null {
  const entry = store.get(key);
  if (!entry || entry.data === undefined) return null;
  return entry.data as T;
}

export function isCachedDataFresh(key: string, maxAgeMs: number): boolean {
  const entry = store.get(key);
  return Boolean(
    entry &&
      entry.data !== undefined &&
      entry.at > 0 &&
      Date.now() - entry.at <= Math.max(0, maxAgeMs),
  );
}

export function setCachedData<T>(key: string, data: T): void {
  bumpVersion(key);
  store.set(key, { data, at: Date.now() });
}

// 保留目前畫面可立即使用的資料，但標記為過期，讓下一次背景抓取校正快取。
export function markCachedDataStale(key: string): void {
  bumpVersion(key);
  const entry = store.get(key);
  if (entry?.data !== undefined) {
    store.set(key, { data: entry.data, at: 0 });
  } else {
    store.delete(key);
  }
}

export function invalidateCachedData(key: string): void {
  bumpVersion(key);
  store.delete(key);
}

export function clearClientDataCache(): void {
  store.clear();
  versions.clear();
}

export async function fetchJsonWithCache<T>(
  key: string,
  url: string,
  options?: {
    maxAgeMs?: number;
    force?: boolean;
    init?: RequestInit;
  },
): Promise<T> {
  const maxAgeMs = options?.maxAgeMs ?? 30_000;
  const force = options?.force ?? false;
  const existing = store.get(key);
  if (
    !force &&
    existing &&
    existing.data !== undefined &&
    existing.at > 0 &&
    Date.now() - existing.at <= maxAgeMs
  ) {
    return existing.data as T;
  }
  if (!force && existing?.promise) {
    return existing.promise as Promise<T>;
  }

  const version = bumpVersion(key);
  const promise = (async () => {
    const response = await fetch(url, {
      ...(options?.init ?? {}),
      cache: "no-store",
    });
    const data = (await response.json().catch(() => null)) as T | null;
    if (!response.ok || data === null) {
      throw new Error(`REQUEST_FAILED:${response.status}`);
    }
    if (versions.get(key) === version) {
      store.set(key, { data, at: Date.now() });
      return data;
    }
    // 期間已有較新的樂觀更新，回傳目前快取內容，避免舊回應蓋掉新狀態
    const current = store.get(key);
    return current?.data !== undefined ? (current.data as T) : data;
  })();

  const latestExisting = store.get(key);
  if (latestExisting) {
    store.set(key, { ...latestExisting, promise: promise as Promise<unknown> });
  } else {
    store.set(key, { at: Date.now(), promise: promise as Promise<unknown> });
  }
  try {
    return await promise;
  } catch (error) {
    if (versions.get(key) === version) {
      const current = store.get(key);
      if (existing?.data !== undefined) {
        store.set(key, { data: existing.data, at: existing.at });
      } else if (current?.promise === promise) {
        store.delete(key);
      }
    }
    throw error;
  }
}

export function prefetchJson(key: string, url: string): void {
  if (typeof window === "undefined") return;
  void fetchJsonWithCache(key, url).catch(() => {
    // 預載失敗不影響目前頁面，實際進入時會再嘗試
  });
}
