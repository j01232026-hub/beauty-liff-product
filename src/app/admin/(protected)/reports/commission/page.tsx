import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import CommissionReportClient from "./commission-report-client";

export const instant = false;
export const prefetch = "force-disabled";

export default async function CommissionReportPage() {
  await connection();
  await requireAdmin();
  return <CommissionReportClient />;
}
