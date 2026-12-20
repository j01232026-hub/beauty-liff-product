import { connection } from "next/server";
import { redirect } from "next/navigation";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import LoginForm from "./login-form";
import styles from "./login.module.css";

export const instant = false;

export default async function AdminLoginPage() {
  await connection();
  if (await isAdminAuthenticated()) {
    redirect("/admin");
  }

  return (
    <main className={styles.page}>
      <section className={styles.card}>
        <p className={styles.brandEn}>NUNA STUDIO</p>
        <h1 className={styles.title}>管理端登入</h1>
        <p className={styles.subtitle}>請輸入管理密碼以進入後台</p>
        <LoginForm />
      </section>
    </main>
  );
}
