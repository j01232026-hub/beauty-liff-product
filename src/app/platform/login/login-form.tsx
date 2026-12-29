"use client";

import { useActionState } from "react";
import BusyButton from "@/components/busy-button";
import { loginPlatformAction, type PlatformLoginState } from "./actions";
import styles from "../platform.module.css";

const INITIAL: PlatformLoginState = { error: null };

export default function PlatformLoginForm() {
  const [state, formAction] = useActionState(
    loginPlatformAction,
    INITIAL,
  );
  return (
    <form action={formAction} className={styles.loginForm}>
      <label className={styles.label} htmlFor="platform-code">
        平台管理密碼
      </label>
      <input
        id="platform-code"
        name="code"
        type="password"
        autoComplete="off"
        required
        className={styles.input}
      />
      {state.error && (
        <p className={styles.error} role="alert">
          {state.error}
        </p>
      )}
      <BusyButton type="submit" className={styles.primaryButton}>
        進入平台
      </BusyButton>
    </form>
  );
}
