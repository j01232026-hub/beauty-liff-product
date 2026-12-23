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
      Date.now() - entry.at <= Math.max(0, maxAgeMs),
  );
}

export function setCachedData<T>(key: string, data: T): void {
  store.set(key, { data, at: Date.now() });
}

export function invalidateCachedData(key: string): void {
  store.delete(key);
}

export function clearClientDataCache(): void {
  store.clear();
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
    Date.now() - existing.at <= maxAgeMs
  ) {
    return existing.data as T;
  }
  if (!force && existing?.promise) {
    return existing.promise as Promise<T>;
  }

  const promise = (async () => {
    const response = await fetch(url, {
      ...(options?.init ?? {}),
      cache: "no-store",
    });
    const data = (await response.json().catch(() => null)) as T | null;
    if (!response.ok || data === null) {
      throw new Error(`REQUEST_FAILED:${response.status}`);
    }
    store.set(key, { data, at: Date.now() });
    return data;
  })();

  if (existing) {
    store.set(key, { ...existing, promise: promise as Promise<unknown> });
  } else {
    store.set(key, { at: Date.now(), promise: promise as Promise<unknown> });
  }
  try {
    return await promise;
  } catch (error) {
    const current = store.get(key);
    if (existing?.data !== undefined) {
      store.set(key, { data: existing.data, at: existing.at });
    } else if (current?.promise === promise) {
      store.delete(key);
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
