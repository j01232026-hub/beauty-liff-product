import { redirect } from "next/navigation";
import { isPlatformAuthenticated } from "@/lib/platform-auth";
import PlatformLoginForm from "./login-form";
import styles from "../platform.module.css";

export const instant = false;

export default async function PlatformLoginPage() {
  if (await isPlatformAuthenticated()) redirect("/platform");
  return (
    <main className={styles.loginPage}>
      <div className={styles.loginCard}>
        <p className={`${styles.brandEn} ${styles.serif}`}>MEIYE MINI PLATFORM</p>
        <h1 className={`${styles.loginTitle} ${styles.serif}`}>
          美業通mini平台管理
        </h1>
        <p className={styles.loginSubtitle}>
          平台開通層與單店後台分開管理，請輸入平台管理密碼。
        </p>
        <PlatformLoginForm />
      </div>
    </main>
  );
}
