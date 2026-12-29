"use client";

import { useActionState, useEffect, useRef } from "react";
import BusyButton from "@/components/busy-button";
import { useGlobalLoading } from "@/components/global-loading";
import { loginAction, type LoginState } from "./actions";
import styles from "./login.module.css";

const initialState: LoginState = { error: null };

export default function LoginForm({
  shops,
  defaultShopId,
}: {
  shops: { id: string; name: string }[];
  defaultShopId: string;
}) {
  const [state, formAction, isPending] = useActionState(
    loginAction,
    initialState,
  );
  const { beginLoading } = useGlobalLoading();
  const loadingRef = useRef<{ finish: () => void } | null>(null);

  useEffect(() => {
    if (!isPending && loadingRef.current) {
      loadingRef.current.finish();
      loadingRef.current = null;
    }
  }, [isPending]);

  useEffect(() => {
    return () => {
      loadingRef.current?.finish();
      loadingRef.current = null;
    };
  }, []);

  return (
    <form
      action={formAction}
      className={styles.form}
      onSubmit={() => {
        loadingRef.current?.finish();
        loadingRef.current = beginLoading();
      }}
    >
      {shops.length > 1 ? (
        <>
          <label className={styles.label} htmlFor="admin-shop">
            店家
          </label>
          <select
            id="admin-shop"
            name="shopId"
            className={`${styles.input} ${styles.select}`}
            defaultValue={defaultShopId}
            required
          >
            <option value="" disabled>
              請選擇要登入的店家
            </option>
            {shops.map((shop) => (
              <option key={shop.id} value={shop.id}>
                {shop.name}
              </option>
            ))}
          </select>
        </>
      ) : shops.length === 1 ? (
        <input type="hidden" name="shopId" value={shops[0].id} />
      ) : null}
      <label className={styles.label} htmlFor="admin-code">
        管理密碼
      </label>
      <input
        id="admin-code"
        name="code"
        type="password"
        className={styles.input}
        autoComplete="current-password"
        required
      />
      {state.error && (
        <p className={styles.error} role="alert">
          {state.error}
        </p>
      )}
      <BusyButton type="submit" className={styles.button} busy={isPending}>
        登入
      </BusyButton>
    </form>
  );
}
