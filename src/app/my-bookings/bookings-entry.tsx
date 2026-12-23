"use client";

import { useEffect, useState } from "react";
import { CustomerPageHeader } from "@/components/customer-frame";
import {
  CLIENT_CACHE_KEYS,
  fetchJsonWithCache,
  peekCachedData,
  prefetchJson,
} from "@/lib/client-data-cache";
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

export default function BookingsEntry() {
  const [me, setMe] = useState<MePayload | null>(() =>
    peekCachedData<MePayload>(CLIENT_CACHE_KEYS.me),
  );

  useEffect(() => {
    let cancelled = false;
    const cached = peekCachedData<MePayload>(CLIENT_CACHE_KEYS.me);
    // 登入狀態確認與本人預約資料可同時抓取，不必等 /api/me 回來才開始查
    prefetchJson(CLIENT_CACHE_KEYS.myBookings, "/api/my-bookings");
    void fetchJsonWithCache<MePayload>(
      CLIENT_CACHE_KEYS.me,
      "/api/me",
      { maxAgeMs: 30_000 },
    )
      .then((data) => {
        if (!cancelled) setMe(data);
      })
      .catch(() => {
        if (!cancelled && !cached) {
          setMe({ customer: null, lineLoginEnabled: false });
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const customer = me?.customer ?? null;

  return (
    <>
      <CustomerPageHeader
        title="我的預約"
        description="輸入手機查詢預約，線上查看紀錄、取消或改期。"
      />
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
