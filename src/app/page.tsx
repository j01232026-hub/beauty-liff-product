import styles from "./page.module.css";

export default function Home() {
  return (
    <main className={styles.page}>
      <section className={styles.card}>
        <p className={styles.brandEn}>NUNA STUDIO</p>
        <h1 className={styles.brand}>帑娜美學</h1>
        <div className={styles.divider} aria-hidden="true" />
        <p className={styles.status}>線上預約系統建置中</p>
        <p className={styles.hours}>
          <span className={styles.hoursLabel}>營業時間</span>
          <span className={styles.hoursValue}>10:00–19:00</span>
        </p>
      </section>
    </main>
  );
}
