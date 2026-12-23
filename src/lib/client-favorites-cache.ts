import {
  CLIENT_CACHE_KEYS,
  markCachedDataStale,
  peekCachedData,
  setCachedData,
} from "./client-data-cache";
import type { WallPortfolio } from "./home-wall-data";

type FavoriteType = "portfolio" | "service";

type HomeMeCache = {
  customer: unknown;
  favoriteKeys: string[];
};

type MeCenterCache = {
  loggedIn: boolean;
  favorites?: WallPortfolio[];
  counts?: { favorites: number } & Record<string, unknown>;
};

const pendingFavoriteMutations = new Set<Promise<unknown>>();
const favoriteCacheListeners = new Set<() => void>();

export function subscribeFavoriteCache(listener: () => void): () => void {
  favoriteCacheListeners.add(listener);
  return () => {
    favoriteCacheListeners.delete(listener);
  };
}

function notifyFavoriteCacheListeners(): void {
  for (const listener of favoriteCacheListeners) {
    listener();
  }
}

// 背景校正前先等收藏寫入完成，避免抓取早於後端寫入而把樂觀結果蓋回舊資料。
export function waitForClientFavoriteSync(): Promise<void> {
  const pending = Array.from(pendingFavoriteMutations);
  if (pending.length === 0) return Promise.resolve();
  return Promise.allSettled(pending).then(() => undefined);
}

export async function runFavoriteSync<T>(task: () => Promise<T>): Promise<T> {
  const promise = task();
  pendingFavoriteMutations.add(promise);
  try {
    return await promise;
  } finally {
    pendingFavoriteMutations.delete(promise);
  }
}

// 點愛心後立即同步首頁收藏 keys 與會員中心收藏清單／數量；
// 快取標記為過期，讓後續背景抓取回來時再以伺服器資料校正。
export function syncFavoriteToClientCache(input: {
  liked: boolean;
  type: FavoriteType;
  id: string;
  portfolio?: WallPortfolio | null;
}): void {
  const favoriteKey = `${input.type}-${input.id}`;
  const homeMe = peekCachedData<HomeMeCache>(CLIENT_CACHE_KEYS.homeMe);
  if (homeMe && Array.isArray(homeMe.favoriteKeys)) {
    const keys = homeMe.favoriteKeys.filter(
      (key): key is string => typeof key === "string",
    );
    const hasKey = keys.includes(favoriteKey);
    const favoriteKeys = input.liked
      ? hasKey
        ? keys
        : [...keys, favoriteKey]
      : keys.filter((key) => key !== favoriteKey);
    setCachedData(CLIENT_CACHE_KEYS.homeMe, { ...homeMe, favoriteKeys });
    markCachedDataStale(CLIENT_CACHE_KEYS.homeMe);
  }

  if (input.type === "portfolio") {
    const meCenter = peekCachedData<MeCenterCache>(CLIENT_CACHE_KEYS.meCenter);
    if (
      meCenter &&
      meCenter.loggedIn &&
      Array.isArray(meCenter.favorites) &&
      meCenter.counts
    ) {
      const exists = meCenter.favorites.some((item) => item.id === input.id);
      let favorites = meCenter.favorites;
      if (input.liked) {
        if (!exists && input.portfolio) {
          favorites = [input.portfolio, ...meCenter.favorites];
        }
      } else if (exists) {
        favorites = meCenter.favorites.filter((item) => item.id !== input.id);
      }
      if (favorites !== meCenter.favorites) {
        setCachedData(CLIENT_CACHE_KEYS.meCenter, {
          ...meCenter,
          favorites,
          counts: { ...meCenter.counts, favorites: favorites.length },
        });
      }
      markCachedDataStale(CLIENT_CACHE_KEYS.meCenter);
    }
  }
  notifyFavoriteCacheListeners();
}
