"use client";

import { useActionState, useEffect, useRef } from "react";
import BusyButton from "@/components/busy-button";
import { useGlobalLoading } from "@/components/global-loading";
import { loginAction, type LoginState } from "./actions";
import styles from "./login.module.css";

const initialState: LoginState = { error: null };

export default function LoginForm() {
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
