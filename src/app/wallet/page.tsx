import WalletClient from "./wallet-client";

// 靜態預渲染外殼：登入身分、餘額、權益與紀錄均由前端進站後向即時 API 取得
export default function WalletPage() {
  return <WalletClient />;
}
