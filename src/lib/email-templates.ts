import {
  WEEKDAY_LABELS,
  isoToTaipeiParts,
  parseDateString,
} from "./calendar";
import { getAppUrl } from "./email";
import type { ShopSettings } from "./shop-settings";
import {
  WALLET_ACCOUNT_LABELS,
  formatLedgerChange,
  formatWalletAmount,
  type WalletAccount,
} from "./wallet";

export type EmailContent = {
  subject: string;
  html: string;
  text: string;
};

type EmailShop = Pick<
  ShopSettings,
  | "name"
  | "nameEn"
  | "address"
  | "phone"
  | "themeColor"
  | "accentColor"
  | "backgroundColor"
  | "lineOaUrl"
  | "contactEmail"
>;

export type AppointmentEmailData = {
  id: string;
  serviceName: string;
  staffName: string;
  startsAt: string;
  endsAt: string;
  customerName: string;
};

export function formatTaipeiDateTime(iso: string): {
  date: string;
  time: string;
  weekday: string;
  dateTime: string;
} {
  const parts = isoToTaipeiParts(iso);
  const parsed = parseDateString(parts.date);
  const [year, month, day] = parts.date.split("-");
  const date = `${year}/${month}/${day}`;
  const weekday = parsed ? `週${WEEKDAY_LABELS[parsed.weekday]}` : "";
  return {
    date,
    time: parts.time,
    weekday,
    dateTime: `${date}${weekday ? `（${weekday}）` : ""} ${parts.time}`,
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

type EmailRow = { label: string; value: string };

type LayoutOptions = {
  heading: string;
  intro?: string;
  rowsTitle?: string;
  rows?: EmailRow[];
  paragraphsTitle?: string;
  paragraphs?: string[];
  primaryButton?: { label: string; url: string };
  link?: { label: string; url: string };
  footerNote?: string;
};

function renderLayout(shop: EmailShop, options: LayoutOptions): string {
  const bg = shop.backgroundColor;
  const ink = shop.themeColor;
  const accent = shop.accentColor;
  const card = "#ffffff";
  const soft = `${accent}2b`;
  const inkSoft = `${ink}b3`;
  const muted = `${ink}8c`;
  const serif =
    "'Noto Serif TC', 'Songti TC', 'STSong', Georgia, 'Times New Roman', serif";
  const sans =
    "'Noto Sans TC', 'PingFang TC', 'Microsoft JhengHei', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";

  const addressLinkHtml = (address: string, color: string) =>
    `<a href="https://www.google.com/maps/search/?api=1&amp;query=${encodeURIComponent(address)}" target="_blank" rel="noopener noreferrer" style="color:${color};text-decoration:none;">${escapeHtml(address)}</a>`;

  const sectionTitleHtml = (title?: string) =>
    title
      ? `<h2 style="margin:0 0 8px;font-family:${serif};font-size:17px;font-weight:600;letter-spacing:0.04em;line-height:1.5;color:${ink};">${escapeHtml(title)}</h2>`
      : "";

  const rowsHtml = options.rows?.length
    ? `${sectionTitleHtml(options.rowsTitle)}<div class="email-info-box" style="width:100%;box-sizing:border-box;margin:0 0 20px;padding:16px;background:${bg};border-radius:16px;">${options.rows
        .map(
          (row) =>
            `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding:10px 0;font-size:13px;line-height:1.5;color:${inkSoft};white-space:nowrap;vertical-align:top;">${escapeHtml(row.label)}</td><td align="right" style="padding:10px 0 10px 12px;font-size:16px;line-height:1.5;font-weight:600;color:${ink};word-break:break-word;">${
              row.label === "地址"
                ? addressLinkHtml(row.value, ink)
                : escapeHtml(row.value)
            }</td></tr></table>`,
        )
        .join("")}</div>`
    : "";

  const paragraphsHtml = options.paragraphs?.length
    ? `${sectionTitleHtml(options.paragraphsTitle)}${options.paragraphs
        .map(
          (text) =>
            `<p style="margin:0 0 14px;font-size:15px;line-height:1.8;color:${ink};white-space:pre-line;">${escapeHtml(text)}</p>`,
        )
        .join("")}`
    : "";

  const buttonHtml = options.primaryButton
    ? `<div style="margin:20px 0 8px;"><a href="${escapeHtml(options.primaryButton.url)}" style="display:block;width:100%;box-sizing:border-box;min-height:48px;padding:14px 20px;background:${ink};color:#ffffff;font-size:16px;font-weight:600;letter-spacing:0.04em;line-height:20px;text-align:center;text-decoration:none;border-radius:999px;">${escapeHtml(options.primaryButton.label)}</a></div>`
    : "";

  const linkHtml = options.link
    ? `<div style="margin:10px 0 0;text-align:center;"><a href="${escapeHtml(options.link.url)}" style="font-size:14px;line-height:1.6;color:${inkSoft};text-decoration:underline;">${escapeHtml(options.link.label)}</a></div>`
    : "";

  const footerInfoParts: string[] = [];
  if (shop.name) footerInfoParts.push(escapeHtml(shop.name));
  if (shop.address) footerInfoParts.push(addressLinkHtml(shop.address, muted));
  if (shop.phone) footerInfoParts.push(escapeHtml(shop.phone));
  const footerInfoHtml = footerInfoParts.join(" ・ ");
  const replyNote = shop.contactEmail?.trim()
    ? "回覆此信即可聯繫店家"
    : "此信件由系統自動寄出，請勿直接回覆";

  return `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(options.heading)}</title>
<style>
@media only screen and (max-width: 620px) {
  .email-outer { padding: 0 !important; }
  .email-card { border-radius: 0 !important; }
}
</style>
</head>
<body style="margin:0;padding:0;background:${bg};font-family:${sans};color:${ink};">
<table role="presentation" class="email-outer" width="100%" cellpadding="0" cellspacing="0" style="background:${bg};padding:24px;">
<tr><td align="center">
<table role="presentation" class="email-card" width="100%" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:${card};border-radius:18px;overflow:hidden;box-shadow:0 2px 10px rgba(74,55,47,0.06);">
<tr><td class="email-content" style="padding:28px 20px;">
<div style="margin:0 0 22px;text-align:center;">
${shop.nameEn ? `<p style="margin:0 0 6px;font-size:13px;line-height:1.5;letter-spacing:0.22em;color:${accent};">${escapeHtml(shop.nameEn)}</p>` : ""}
<p style="margin:0;font-family:${serif};font-size:24px;font-weight:600;letter-spacing:0.1em;line-height:1.4;color:${ink};">${escapeHtml(shop.name)}</p>
<div style="width:36px;height:4px;margin:12px auto 0;border-radius:2px;background:${accent};"></div>
</div>
<h1 style="margin:0 0 12px;font-family:${serif};font-size:17px;font-weight:600;letter-spacing:0.04em;line-height:1.5;color:${ink};">${escapeHtml(options.heading)}</h1>
${options.intro ? `<p style="margin:0 0 16px;font-size:15px;line-height:1.8;color:${inkSoft};">${escapeHtml(options.intro)}</p>` : ""}
${rowsHtml}
${paragraphsHtml}
${buttonHtml}
${linkHtml}
${options.footerNote ? `<p style="margin:16px 0 0;padding:12px 14px;background:${soft};border-radius:12px;font-size:13px;line-height:1.7;color:${inkSoft};">${escapeHtml(options.footerNote)}</p>` : ""}
</td></tr>
<tr><td class="email-footer" width="100%" style="width:100%;box-sizing:border-box;padding:16px 20px;background:${bg};text-align:center;">
${footerInfoHtml ? `<p style="margin:0 0 4px;font-size:13px;line-height:1.7;color:${muted};">${footerInfoHtml}</p>` : ""}
<p style="margin:0;font-size:13px;line-height:1.7;color:${muted};">${escapeHtml(replyNote)}</p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

function renderText(
  shop: EmailShop,
  options: LayoutOptions & { subject: string },
): string {
  const lines: string[] = [
    shop.nameEn ? `${shop.name} ${shop.nameEn}` : shop.name,
    "",
    options.heading,
  ];
  if (options.intro) lines.push("", options.intro);
  if (options.rows?.length) {
    lines.push("");
    if (options.rowsTitle) lines.push(`【${options.rowsTitle}】`);
    for (const row of options.rows) {
      lines.push(`${row.label}：${row.value}`);
    }
  }
  if (options.paragraphs?.length) {
    if (options.paragraphsTitle) lines.push("", `【${options.paragraphsTitle}】`);
    for (const paragraph of options.paragraphs) {
      lines.push("", paragraph);
    }
  }
  if (options.primaryButton) {
    lines.push("", `${options.primaryButton.label}：${options.primaryButton.url}`);
  }
  if (options.link) {
    lines.push(`${options.link.label}：${options.link.url}`);
  }
  if (options.footerNote) lines.push("", options.footerNote);
  const footerParts = [shop.name, shop.address, shop.phone].filter(Boolean);
  lines.push("", "——", footerParts.join(" ・ "));
  return lines.join("\n");
}

function buildContent(
  shop: EmailShop,
  subject: string,
  options: LayoutOptions,
): EmailContent {
  return {
    subject,
    html: renderLayout(shop, options),
    text: renderText(shop, { ...options, subject }),
  };
}

export function renderBookingConfirmationEmail(
  shop: EmailShop,
  appointment: AppointmentEmailData,
): EmailContent {
  const when = formatTaipeiDateTime(appointment.startsAt);
  const appUrl = getAppUrl();
  const subject = `${shop.name} 預約確認 ${when.date} ${when.time} ${appointment.serviceName}`;
  const rows: EmailRow[] = [
    { label: "服務", value: appointment.serviceName },
    { label: "美容師", value: appointment.staffName || "未指定" },
    { label: "日期", value: `${when.date}（${when.weekday}）` },
    { label: "時間", value: when.time },
  ];
  if (shop.address) rows.push({ label: "地址", value: shop.address });

  return buildContent(shop, subject, {
    heading: "預約確認",
    intro: `${appointment.customerName} 您好，您的預約已成功建立，期待與您見面。`,
    rows,
    primaryButton: {
      label: "查看或修改預約",
      url: `${appUrl}/my-bookings`,
    },
    link: {
      label: "加入行事曆（下載 .ics）",
      url: `${appUrl}/api/bookings/${appointment.id}/ics`,
    },
    footerNote:
      "需要取消或改期？請從「我的預約」頁面操作，或直接與店家聯繫。",
  });
}

export function renderReminderEmail(
  shop: EmailShop,
  appointment: AppointmentEmailData,
  timing: "day_before" | "2h",
): EmailContent {
  const when = formatTaipeiDateTime(appointment.startsAt);
  const appUrl = getAppUrl();
  const subject =
    timing === "day_before"
      ? `${shop.name} 明日預約提醒 ${when.date} ${when.time} ${appointment.serviceName}`
      : `${shop.name} 預約提醒 ${when.date} ${when.time} ${appointment.serviceName}`;
  const rows: EmailRow[] = [
    { label: "服務", value: appointment.serviceName },
    { label: "美容師", value: appointment.staffName || "未指定" },
    { label: "日期", value: `${when.date}（${when.weekday}）` },
    { label: "時間", value: when.time },
  ];
  if (shop.address) rows.push({ label: "地址", value: shop.address });

  return buildContent(shop, subject, {
    heading: timing === "day_before" ? "明日預約提醒" : "預約即將開始",
    intro:
      timing === "day_before"
        ? `${appointment.customerName} 您好，提醒您明天有一筆預約，請預留時間準時出席。`
        : `${appointment.customerName} 您好，您的預約將在 2 小時後開始，出門前別忘了確認時間與地點。`,
    rows,
    primaryButton: {
      label: "查看我的預約",
      url: `${appUrl}/my-bookings`,
    },
    link: {
      label: "加入行事曆（下載 .ics）",
      url: `${appUrl}/api/bookings/${appointment.id}/ics`,
    },
    footerNote: "如需取消或改期，請盡早由「我的預約」頁面操作。",
  });
}

export function renderCancellationEmail(
  shop: EmailShop,
  appointment: AppointmentEmailData,
): EmailContent {
  const when = formatTaipeiDateTime(appointment.startsAt);
  const appUrl = getAppUrl();
  const subject = `${shop.name} 預約已取消 ${when.date} ${when.time} ${appointment.serviceName}`;
  const rows: EmailRow[] = [
    { label: "服務", value: appointment.serviceName },
    { label: "原預約日期", value: `${when.date}（${when.weekday}）` },
    { label: "原預約時間", value: when.time },
  ];

  return buildContent(shop, subject, {
    heading: "預約已取消",
    intro: `${appointment.customerName} 您好，您的預約已取消，時段已重新開放。`,
    rows,
    primaryButton: {
      label: "重新預約",
      url: `${appUrl}/services`,
    },
    footerNote: "若這不是您本人的操作，請盡快與店家聯繫。",
  });
}

export function renderRescheduleEmail(
  shop: EmailShop,
  appointment: AppointmentEmailData,
  oldStartsAt: string | null,
): EmailContent {
  const when = formatTaipeiDateTime(appointment.startsAt);
  const appUrl = getAppUrl();
  const subject = `${shop.name} 預約已改期 ${when.date} ${when.time} ${appointment.serviceName}`;
  const rows: EmailRow[] = [
    { label: "服務", value: appointment.serviceName },
    { label: "美容師", value: appointment.staffName || "未指定" },
    { label: "新日期", value: `${when.date}（${when.weekday}）` },
    { label: "新時間", value: when.time },
  ];
  if (shop.address) rows.push({ label: "地址", value: shop.address });
  const paragraphs: string[] = [];
  if (oldStartsAt) {
    const oldWhen = formatTaipeiDateTime(oldStartsAt);
    paragraphs.push(`原預約時段：${oldWhen.dateTime}，已為您更新為上方新時段。`);
  }

  return buildContent(shop, subject, {
    heading: "預約已改期",
    intro: `${appointment.customerName} 您好，您的預約時間已更新。`,
    rows,
    paragraphs,
    primaryButton: {
      label: "查看我的預約",
      url: `${appUrl}/my-bookings`,
    },
    link: {
      label: "加入行事曆（下載 .ics）",
      url: `${appUrl}/api/bookings/${appointment.id}/ics`,
    },
    footerNote: "如需再次調整，請由「我的預約」頁面操作。",
  });
}

export function renderAftercareEmail(
  shop: EmailShop,
  input: {
    customerName: string;
    serviceName: string;
    aftercareText: string;
    aftercareDays: number | null;
  },
): EmailContent {
  const appUrl = getAppUrl();
  const subject = `${shop.name} 售後照護提醒`;
  const paragraphs = [input.aftercareText];
  return buildContent(shop, subject, {
    heading: "售後照護提醒",
    intro: `${input.customerName} 您好，感謝您今天選擇「${input.serviceName}」，以下為售後照護說明：`,
    paragraphs,
    rows: input.aftercareDays
      ? [{ label: "建議照護期", value: `${input.aftercareDays} 天內` }]
      : undefined,
    primaryButton: {
      label: "查看服務項目",
      url: `${appUrl}/services`,
    },
    footerNote:
      "若出現異常紅腫、不適或對照護方式有疑問，請盡快與店家聯繫。",
  });
}

export type WalletChangePayload = {
  account: WalletAccount;
  changeAmount: number;
  balanceAfter: number;
};

// 結帳完成只寄一封：售後照護與錢包異動合併在同一封信的兩個區段
export function renderCheckoutEmail(
  shop: EmailShop,
  input: {
    customerName: string;
    aftercare: {
      serviceName: string;
      aftercareText: string;
      aftercareDays: number | null;
    } | null;
    walletChanges: WalletChangePayload[];
    note: string;
  },
): EmailContent | null {
  const hasAftercare = Boolean(input.aftercare?.aftercareText.trim());
  const hasWallet = input.walletChanges.length > 0;
  if (!hasAftercare && !hasWallet) return null;

  const appUrl = getAppUrl();
  const subject = `${shop.name} 結帳完成通知`;

  const rows: EmailRow[] = hasWallet
    ? input.walletChanges.map((change) => ({
        label: WALLET_ACCOUNT_LABELS[change.account] ?? change.account,
        value: `${formatLedgerChange(change.account, change.changeAmount)}（餘額 ${formatWalletAmount(change.account, change.balanceAfter)}）`,
      }))
    : [];

  const paragraphs: string[] = [];
  if (hasAftercare && input.aftercare) {
    paragraphs.push(
      `服務：${input.aftercare.serviceName}`,
      input.aftercare.aftercareText.trim(),
    );
    if (input.aftercare.aftercareDays) {
      paragraphs.push(`建議照護期：${input.aftercare.aftercareDays} 天內`);
    }
    if (input.note) paragraphs.push(`本次結帳備註：${input.note}`);
  } else if (input.note) {
    paragraphs.push(`本次結帳備註：${input.note}`);
  }

  return buildContent(shop, subject, {
    heading: "結帳完成",
    intro: `${input.customerName} 您好，感謝您的消費，以下為本次結帳相關資訊。`,
    rowsTitle: hasWallet ? "錢包餘額變化" : undefined,
    rows: hasWallet ? rows : undefined,
    paragraphsTitle: hasAftercare ? "售後照護" : undefined,
    paragraphs: paragraphs.length > 0 ? paragraphs : undefined,
    primaryButton: {
      label: "查看服務項目",
      url: `${appUrl}/services`,
    },
    footerNote:
      "若對結帳內容、售後照護或錢包餘額有疑問，請盡快與店家聯繫。",
  });
}

export function renderWalletEmail(
  shop: EmailShop,
  input: {
    customerName: string;
    changes: WalletChangePayload[];
    note: string;
  },
): EmailContent {
  const appUrl = getAppUrl();
  const subject = `${shop.name} 錢包餘額異動通知`;
  const rows: EmailRow[] = input.changes.map((change) => ({
    label: WALLET_ACCOUNT_LABELS[change.account] ?? change.account,
    value: `${formatLedgerChange(change.account, change.changeAmount)}（餘額 ${formatWalletAmount(change.account, change.balanceAfter)}）`,
  }));
  return buildContent(shop, subject, {
    heading: "錢包餘額異動",
    intro: `${input.customerName} 您好，您的會員錢包有以下異動：`,
    rows,
    paragraphs: input.note ? [`說明：${input.note}`] : undefined,
    primaryButton: {
      label: "查看我的預約",
      url: `${appUrl}/my-bookings`,
    },
    footerNote: "如對餘額異動有疑問，請與店家聯繫確認。",
  });
}

