import ServicesClient from "./services-client";

// 靜態預渲染外殼，服務價目資料由前端進站後向 /api/services-catalog 取得
export default function CustomerServicesIndexPage() {
  return <ServicesClient />;
}
