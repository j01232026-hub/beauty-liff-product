import { redirect } from "next/navigation";

// 舊錢包路由相容：導向「我」頁的錢包明細
export default function WalletPage() {
  redirect("/me?tab=wallet");
}
