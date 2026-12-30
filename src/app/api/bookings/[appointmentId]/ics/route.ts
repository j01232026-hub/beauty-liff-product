import { connection } from "next/server";
import { getCurrentShopSettings } from "@/lib/shop-settings-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

function toIcsUtc(dateIso: string): string {
  return new Date(dateIso)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ appointmentId: string }> },
) {
  await connection();
  const { appointmentId } = await context.params;
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return new Response("Not found", { status: 404 });
  }

  const shopRow = await getCurrentShopSettings();
  if (!shopRow) {
    console.warn(
      "[api/bookings/ics] rejected",
      JSON.stringify({
        shopId: null,
        appointmentId,
        reason: "missing_or_invalid_shop",
      }),
    );
    return new Response("Not found", { status: 404 });
  }

  const { data: appointment } = await supabase
    .from("appointments")
    .select(
      "id, shop_id, staff_id, service_name, starts_at, ends_at, status",
    )
    .eq("id", appointmentId)
    .eq("shop_id", shopRow.id)
    .eq("status", "confirmed")
    .maybeSingle();

  if (!appointment) {
    console.warn(
      "[api/bookings/ics] rejected",
      JSON.stringify({
        shopId: shopRow.id,
        appointmentId,
        reason: "not_found_or_other_shop",
      }),
    );
    return new Response("Not found", { status: 404 });
  }

  const staffResult = appointment.staff_id
    ? await supabase
        .from("staff_members")
        .select("display_name")
        .eq("id", appointment.staff_id)
        .eq("shop_id", shopRow.id)
        .maybeSingle()
    : { data: null, error: null };

  if (!shopRow || shopRow.id !== appointment.shop_id) {
    console.warn(
      "[api/bookings/ics] rejected",
      JSON.stringify({
        shopId: shopRow?.id ?? null,
        appointmentShopId: appointment.shop_id,
        appointmentId,
        reason: "shop_mismatch",
      }),
    );
    return new Response("Not found", { status: 404 });
  }

  const staffName =
    (staffResult.data as { display_name: string } | null)?.display_name ?? "";
  const summary = `${appointment.service_name}｜${shopRow.name}`;
  const descriptionParts = [
    `服務：${appointment.service_name}`,
    staffName ? `美容師：${staffName}` : null,
    `店家：${shopRow.name}`,
  ].filter(Boolean);

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//NUNA//Booking//ZH",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${appointment.id}@beauty-liff-product`,
    `DTSTAMP:${toIcsUtc(new Date().toISOString())}`,
    `DTSTART:${toIcsUtc(String(appointment.starts_at))}`,
    `DTEND:${toIcsUtc(String(appointment.ends_at))}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `LOCATION:${escapeIcsText(shopRow.address ?? "")}`,
    `DESCRIPTION:${escapeIcsText(descriptionParts.join("\n"))}`,
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ];

  return new Response(lines.join("\r\n"), {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="booking-${appointment.id.slice(0, 8)}.ics"`,
      "Cache-Control": "no-store",
    },
  });
}
