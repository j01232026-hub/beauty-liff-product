"use client";

import { useEffect, useState } from "react";
import { LineLoginButton } from "@/components/line-auth-provider";
import MyBookingsClient from "./my-bookings-client";
import styles from "./my-bookings.module.css";

type MeCustomer = {
  name: string;
  phone: string | null;
  avatarUrl: string | null;
  lineDisplayName: string | null;
  linePictureUrl: string | null;
};

type MePayload = {
  customer: MeCustomer | null;
  lineLoginEnabled: boolean;
};

export default function BookingsEntry({ shopName }: { shopName: string }) {
  const [me, setMe] = useState<MePayload | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch("/api/me", { cache: "no-store" });
        const data = (await response.json()) as MePayload;
        if (!cancelled && response.ok) {
          setMe(data);
        } else if (!cancelled) {
          setMe({ customer: null, lineLoginEnabled: false });
        }
      } catch {
        if (!cancelled) setMe({ customer: null, lineLoginEnabled: false });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const customer = me?.customer ?? null;

  return (
    <>
      <header className={styles.header}>
        <div className={styles.headerTop}>
          <div>
            {shopName && <p className={styles.eyebrow}>{shopName}</p>}
            <h1 className={`${styles.title} ${styles.serif}`}>我的預約</h1>
          </div>
          {!me ? (
            <span className={`${styles.skeletonBlock} ${styles.skeletonBadge}`} />
          ) : customer ? (
            <span className={styles.headerLoggedBadge}>已登入</span>
          ) : (
            <LineLoginButton className={styles.headerLoginButton}>
              LINE 登入
            </LineLoginButton>
          )}
        </div>
        {!me ? (
          <span className={`${styles.skeletonBlock} ${styles.skeletonText}`} />
        ) : (
          <p className={styles.subtitle}>
            {customer
              ? `已使用 LINE 登入，自動顯示 ${customer.name || "本人"} 的預約與候補。`
              : "輸入手機查詢預約，可查看未來預約與過去紀錄，並可取消或改期；也可使用 LINE 登入自動帶出本人資料。"}
          </p>
        )}
      </header>
      {me ? (
        <MyBookingsClient
          customer={
            customer
              ? {
                  name: customer.name,
                  phone: customer.phone,
                  avatarUrl: customer.avatarUrl,
                }
              : null
          }
        />
      ) : (
        <div className={styles.formCard} aria-busy="true" aria-label="預約資料載入中">
          <span className={`${styles.skeletonBlock} ${styles.skeletonLabel}`} />
          <span className={`${styles.skeletonBlock} ${styles.skeletonInput}`} />
          <span className={`${styles.skeletonBlock} ${styles.skeletonButton}`} />
        </div>
      )}
    </>
  );
}
