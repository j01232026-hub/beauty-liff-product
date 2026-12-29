"use client";

import { useEffect } from "react";
import {
  ADMIN_SHELL_COOKIE,
  ADMIN_SHELL_MAX_AGE,
  ADMIN_SHELL_PATH,
} from "@/lib/admin-shell-cookie";

// 讓後台 shell cookie 與目前管理店家保持同步（例如剛儲存配色或 Logo 後重新整理，
// 下一次首屏即可直接使用新的底色與 Logo，不會先閃公開店家配色）。
export default function AdminShellSync({ value }: { value: string }) {
  useEffect(() => {
    if (!value) return;
    try {
      const secure = window.location.protocol === "https:" ? "; secure" : "";
      document.cookie = `${ADMIN_SHELL_COOKIE}=${value}; path=${ADMIN_SHELL_PATH}; max-age=${ADMIN_SHELL_MAX_AGE}; samesite=lax${secure}`;
      // 根 layout 的 metadata 是公開店家名稱，hydration 時可能覆寫標題；
      // 這裡在後台掛載後同步回目前管理店家標題。
      const payload = JSON.parse(decodeURIComponent(value)) as { title?: unknown };
      if (typeof payload.title === "string" && payload.title) {
        document.title = payload.title;
      }
    } catch {
      // ignore
    }
  }, [value]);
  return null;
}
