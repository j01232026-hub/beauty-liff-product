"use client";

import { useActionState } from "react";
import { loginAction, type LoginState } from "./actions";
import styles from "./login.module.css";

const initialState: LoginState = { error: null };

export default function LoginForm() {
  const [state, formAction, isPending] = useActionState(
    loginAction,
    initialState,
  );

  return (
    <form action={formAction} className={styles.form}>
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
      <button type="submit" className={styles.button} disabled={isPending}>
        {isPending ? "登入中…" : "登入"}
      </button>
    </form>
  );
}
