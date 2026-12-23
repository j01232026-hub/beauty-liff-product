import styles from "./pay.module.css";

export default function PayBrandHeader({
  name,
  nameEn,
}: {
  name: string;
  nameEn: string;
}) {
  return (
    <header className={styles.brandHeader}>
      <div className={styles.brandName}>{name}</div>
      <div className={styles.brandNameEn}>{nameEn}</div>
    </header>
  );
}
