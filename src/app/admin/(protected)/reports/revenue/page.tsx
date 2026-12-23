import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import RevenueReportClient from "./revenue-report-client";

export const instant = false;
export const prefetch = "force-disabled";

export default async function RevenueReportPage() {
  await connection();
  await requireAdmin();
  return <RevenueReportClient />;
}
