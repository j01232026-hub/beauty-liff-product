"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";
import { useFormStatus } from "react-dom";
import styles from "./busy-button.module.css";

type BusyButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
  children: ReactNode;
  /** 未提供時沿用所屬 form action 的送出狀態 */
  busy?: boolean;
  busyText?: string;
};

export default function BusyButton({
  children,
  busy,
  busyText = "處理中…",
  className,
  disabled,
  type = "button",
  ...rest
}: BusyButtonProps) {
  const formStatus = useFormStatus();
  const isBusy = busy ?? formStatus.pending;

  return (
    <button
      {...rest}
      type={type}
      className={className}
      disabled={disabled || isBusy}
      aria-busy={isBusy || undefined}
    >
      {isBusy ? (
        <>
          <span className={styles.spinner} aria-hidden="true" />
          <span>{busyText}</span>
        </>
      ) : (
        children
      )}
    </button>
  );
}
