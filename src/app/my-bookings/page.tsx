import CustomerFrame from "@/components/customer-frame";
import BookingsEntry from "./bookings-entry";
import styles from "./my-bookings.module.css";

// 靜態預渲染外殼：個人登入身分與預約資料由前端進站後向即時 API 取得
export default function MyBookingsPage() {
  return (
    <CustomerFrame active="bookings">
      <div className={styles.container}>
        <BookingsEntry />
      </div>
    </CustomerFrame>
  );
}
