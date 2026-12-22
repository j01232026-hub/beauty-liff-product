import HomeClient from "./home-client";

// 靜態預渲染外殼：Loading 由根 layout 的靜態區塊先繪製，店家與作品資料由前端進站後 fetch
export default function Home() {
  return <HomeClient />;
}
