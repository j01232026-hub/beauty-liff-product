import {
  WEEKDAY_LABELS,
  isoToTaipeiParts,
  parseDateString,
} from "./calendar";
import { getEmailLinks } from "./email-links";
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
  | "id"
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

type EmailButton = { label: string; url: string };

type LayoutOptions = {
  badge?: string;
  heading: string;
  intro?: string;
  rowsTitle?: string;
  rows?: EmailRow[];
  paragraphsTitle?: string;
  paragraphs?: string[];
  primaryButton?: EmailButton;
  secondaryButton?: EmailButton;
  link?: EmailButton;
  footerNote?: string;
};

function renderLayout(shop: EmailShop, options: LayoutOptions): string {
  const bg = shop.backgroundColor;
  const ink = shop.themeColor;
  const accent = shop.accentColor;
  const card = "#ffffff";
  const soft = `${accent}33`;
  const line = `${accent}33`;
  const inkSoft = `${ink}b3`;
  const muted = `${ink}99`;
  const serif =
    "'Noto Serif TC', 'Songti TC', 'STSong', Georgia, 'Times New Roman', serif";
  const sans =
    "'Noto Sans TC', 'PingFang TC', 'Microsoft JhengHei', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";

  const addressLinkHtml = (address: string, color: string) => {
    const mapsUrl = getEmailLinks().googleMaps(address);
    return `<a href="${escapeHtml(mapsUrl)}" target="_blank" rel="noopener noreferrer" style="color:${color};text-decoration:none;">${escapeHtml(address)}</a>`;
  };

  const sectionTitleHtml = (title?: string) =>
    title
      ? `<h2 style="margin:0 0 8px;font-family:${serif};font-size:15px;font-weight:700;letter-spacing:0.04em;line-height:1.5;color:${ink};">${escapeHtml(title)}</h2>`
      : "";

  const headerHtml = shop.nameEn
    ? `<p style="margin:0;text-align:center;font-family:${serif};font-size:20px;font-weight:600;letter-spacing:2px;line-height:1.4;color:${ink};">${escapeHtml(shop.name)}</p>
<p style="margin:4px 0 18px;text-align:center;font-size:11px;line-height:1.5;letter-spacing:4px;color:${accent};">${escapeHtml(shop.nameEn)}</p>`
    : `<p style="margin:0 0 18px;text-align:center;font-family:${serif};font-size:20px;font-weight:600;letter-spacing:2px;line-height:1.4;color:${ink};">${escapeHtml(shop.name)}</p>`;

  const badgeHtml = options.badge
    ? `<div style="margin:0 0 10px;text-align:center;"><span style="display:inline-block;padding:4px 12px;border-radius:999px;background:${soft};color:${ink};font-size:13px;font-weight:700;line-height:1.5;">${escapeHtml(options.badge)}</span></div>`
    : "";

  const rowsHtml = options.rows?.length
    ? `${sectionTitleHtml(options.rowsTitle)}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;margin:0 0 4px;">${options.rows
        .map(
          (row) =>
            `<tr><td style="width:1%;padding:11px 0;border-bottom:1px solid ${line};font-size:14px;line-height:1.5;color:${inkSoft};white-space:nowrap;vertical-align:top;">${escapeHtml(row.label)}</td><td align="right" style="padding:11px 0 11px 12px;border-bottom:1px solid ${line};font-size:15px;line-height:1.5;font-weight:600;color:${ink};text-align:right;word-break:break-word;">${
              row.label === "地址"
                ? addressLinkHtml(row.value, ink)
                : escapeHtml(row.value)
            }</td></tr>`,
        )
        .join("")}</table>`
    : "";

  const paragraphsHtml = options.paragraphs?.length
    ? `<div style="margin:14px 0 0;">${sectionTitleHtml(options.paragraphsTitle)}${options.paragraphs
        .map(
          (text) =>
            `<p style="margin:0 0 10px;font-size:15px;line-height:1.8;color:${ink};white-space:pre-line;">${escapeHtml(text)}</p>`,
        )
        .join("")}</div>`
    : "";

  const primaryHtml = options.primaryButton
    ? `<div style="margin-top:16px;"><a href="${escapeHtml(options.primaryButton.url)}" style="display:block;width:100%;box-sizing:border-box;padding:14px 16px;border-radius:12px;background:${ink};color:#ffffff;font-size:16px;font-weight:700;letter-spacing:0.04em;line-height:20px;text-align:center;text-decoration:none;">${escapeHtml(options.primaryButton.label)}</a></div>`
    : "";

  const secondaryHtml = options.secondaryButton
    ? `<div style="margin-top:${options.primaryButton ? 10 : 16}px;"><a href="${escapeHtml(options.secondaryButton.url)}" style="display:block;width:100%;box-sizing:border-box;padding:14px 16px;border-radius:12px;background:${soft};color:${ink};font-size:16px;font-weight:700;letter-spacing:0.04em;line-height:20px;text-align:center;text-decoration:none;">${escapeHtml(options.secondaryButton.label)}</a></div>`
    : "";

  const linkHtml = options.link
    ? `<div style="margin:10px 0 0;text-align:center;"><a href="${escapeHtml(options.link.url)}" style="font-size:14px;line-height:1.6;color:${inkSoft};text-decoration:underline;">${escapeHtml(options.link.label)}</a></div>`
    : "";

  const footerNoteHtml = options.footerNote
    ? `<p style="margin:14px 0 0;font-size:13px;line-height:1.7;color:${inkSoft};">${escapeHtml(options.footerNote)}</p>`
    : "";

  const replyNote = shop.contactEmail?.trim()
    ? "回覆此信即可聯繫店家"
    : "此信件由系統自動寄出，請勿直接回覆";

  return `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(options.heading)}</title>
</head>
<body style="margin:0;padding:0;background:${bg};font-family:${sans};color:${ink};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${bg};">
<tr><td align="center" style="padding:16px 12px 24px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:${card};border-radius:16px;box-shadow:0 2px 10px rgba(74,55,47,0.06);">
<tr><td style="padding:24px 20px;">
${headerHtml}
${badgeHtml}
<h1 style="margin:0 0 8px;text-align:center;font-family:${serif};font-size:17px;font-weight:700;letter-spacing:0.04em;line-height:1.5;color:${ink};">${escapeHtml(options.heading)}</h1>
${options.intro ? `<p style="margin:0 0 18px;text-align:center;font-size:14px;line-height:1.6;color:${inkSoft};">${escapeHtml(options.intro)}</p>` : ""}
${rowsHtml}
${paragraphsHtml}
${primaryHtml}
${secondaryHtml}
${linkHtml}
${footerNoteHtml}
</td></tr>
</table>
<p style="margin:14px 0 0;text-align:center;font-size:12px;line-height:1.6;color:${muted};">${escapeHtml(replyNote)}</p>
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
    ...(options.badge ? [`【${options.badge}】`] : []),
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
  if (options.secondaryButton) {
    lines.push(`${options.secondaryButton.label}：${options.secondaryButton.url}`);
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
  const links = getEmailLinks(shop.id);
  const subject = `${shop.name} 預約確認 ${when.date} ${when.time} ${appointment.serviceName}`;
  const rows: EmailRow[] = [
    { label: "服務", value: appointment.serviceName },
    { label: "美容師", value: appointment.staffName || "未指定" },
    {
      label: "日期時間",
      value: `${when.date}（${when.weekday}） ${when.time}`,
    },
  ];
  if (shop.address) rows.push({ label: "地址", value: shop.address });

  return buildContent(shop, subject, {
    heading: "預約已確認",
    intro: `${appointment.customerName} 您好，期待與您見面`,
    rows,
    primaryButton: {
      label: "加入行事曆",
      url: links.bookingIcs(appointment.id),
    },
    secondaryButton: {
      label: "查看 / 取消 / 改期",
      url: links.myBookings,
    },
    footerNote:
      "如需取消或改期，請點上方連結，或直接回覆這封信",
  });
}

export function renderReminderEmail(
  shop: EmailShop,
  appointment: AppointmentEmailData,
  timing: "day_before" | "2h",
): EmailContent {
  const when = formatTaipeiDateTime(appointment.startsAt);
  const links = getEmailLinks(shop.id);
  const subject =
    timing === "day_before"
      ? `${shop.name} 明日預約提醒 ${when.date} ${when.time} ${appointment.serviceName}`
      : `${shop.name} 預約提醒 ${when.date} ${when.time} ${appointment.serviceName}`;
  const rows: EmailRow[] = [
    { label: "美容師", value: appointment.staffName || "未指定" },
  ];
  if (shop.address) rows.push({ label: "地址", value: shop.address });
  rows.push({
    label: "小提醒",
    value:
      timing === "day_before"
        ? "請預留時間準時出席"
        : "出門前請確認時間與地點",
  });

  return buildContent(shop, subject, {
    badge: timing === "day_before" ? "明天見" : "今天見",
    heading: `${when.date}（${when.weekday}） ${when.time} ${appointment.serviceName}`,
    intro:
      timing === "day_before"
        ? `${appointment.customerName} 您好，提醒您明天有一筆預約，請預留時間準時出席`
        : `${appointment.customerName} 您好，您的預約即將開始`,
    rows,
    primaryButton: {
      label: "查看我的預約",
      url: links.myBookings,
    },
    secondaryButton: {
      label: "加入行事曆",
      url: links.bookingIcs(appointment.id),
    },
    footerNote:
      "若臨時無法前來，請提前取消或改期，讓時段留給其他客人，謝謝您。",
  });
}

export function renderCancellationEmail(
  shop: EmailShop,
  appointment: AppointmentEmailData,
): EmailContent {
  const when = formatTaipeiDateTime(appointment.startsAt);
  const links = getEmailLinks(shop.id);
  const subject = `${shop.name} 預約已取消 ${when.date} ${when.time} ${appointment.serviceName}`;
  const rows: EmailRow[] = [
    { label: "服務", value: appointment.serviceName },
    {
      label: "原預約時間",
      value: `${when.date}（${when.weekday}） ${when.time}`,
    },
  ];
  if (shop.address) rows.push({ label: "地址", value: shop.address });

  return buildContent(shop, subject, {
    heading: "預約已取消",
    intro: `${appointment.customerName} 您好，您的預約已取消，時段已重新開放`,
    rows,
    primaryButton: {
      label: "重新預約",
      url: links.services,
    },
    secondaryButton: {
      label: "查看我的預約",
      url: links.myBookings,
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
  const links = getEmailLinks(shop.id);
  const subject = `${shop.name} 預約已改期 ${when.date} ${when.time} ${appointment.serviceName}`;
  const rows: EmailRow[] = [
    { label: "服務", value: appointment.serviceName },
    { label: "美容師", value: appointment.staffName || "未指定" },
    {
      label: "新預約時間",
      value: `${when.date}（${when.weekday}） ${when.time}`,
    },
  ];
  if (oldStartsAt) {
    const oldWhen = formatTaipeiDateTime(oldStartsAt);
    rows.push({ label: "原預約時間", value: oldWhen.dateTime });
  }
  if (shop.address) rows.push({ label: "地址", value: shop.address });

  return buildContent(shop, subject, {
    heading: "預約已改期",
    intro: `${appointment.customerName} 您好，您的預約時間已更新`,
    rows,
    primaryButton: {
      label: "查看我的預約",
      url: links.myBookings,
    },
    secondaryButton: {
      label: "加入行事曆",
      url: links.bookingIcs(appointment.id),
    },
    footerNote: "如需再次調整，請點上方連結操作。",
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
  const links = getEmailLinks(shop.id);
  const subject = `${shop.name} 售後照護提醒`;
  const paragraphs = [input.aftercareText];
  return buildContent(shop, subject, {
    heading: "售後照護提醒",
    intro: `${input.customerName} 您好，感謝您今天選擇「${input.serviceName}」`,
    paragraphs,
    rows: input.aftercareDays
      ? [{ label: "建議照護期", value: `${input.aftercareDays} 天內` }]
      : undefined,
    primaryButton: {
      label: "查看服務項目",
      url: links.services,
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

  const links = getEmailLinks(shop.id);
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
    intro: `${input.customerName} 您好，感謝您的消費`,
    rowsTitle: hasWallet ? "錢包餘額變化" : undefined,
    rows: hasWallet ? rows : undefined,
    paragraphsTitle: hasAftercare ? "售後照護" : undefined,
    paragraphs: paragraphs.length > 0 ? paragraphs : undefined,
    primaryButton: {
      label: "查看服務項目",
      url: links.services,
    },
    footerNote:
      "若對結帳內容、售後照護或錢包餘額有疑問，請盡快與店家聯繫。",
  });
}

function formatExpiryDate(value: string): string {
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    const [year, month, day] = trimmed.slice(0, 10).split("-");
    return `${year}/${month}/${day}`;
  }
  return trimmed;
}

export function renderEntitlementExpiryEmail(
  shop: EmailShop,
  input: {
    customerName: string;
    entitlementTitle: string;
    entitlementKindLabel: string;
    expiresAt: string;
  },
): EmailContent {
  const links = getEmailLinks(shop.id);
  const expiresLabel = formatExpiryDate(input.expiresAt);
  const subject = `${shop.name} ${input.entitlementTitle}到 ${expiresLabel} 到期`;
  return buildContent(shop, subject, {
    heading: "權益到期提醒",
    intro: `${input.customerName} 您好，您的售後權益即將到期`,
    rows: [
      { label: "權益內容", value: input.entitlementTitle },
      { label: "權益種類", value: input.entitlementKindLabel },
      { label: "到期日", value: expiresLabel },
    ],
    primaryButton: {
      label: "立即預約",
      url: links.services,
    },
    footerNote: "請於到期日前預約使用，逾期恕無法使用。",
  });
}

// 回客清單手動寄出的提醒信：沒有權益時只寫一般回客邀請，不出現「免費」字樣
export function renderReturnReminderEmail(
  shop: EmailShop,
  input: {
    customerName: string;
    summaryLines: string[];
    entitlement: { title: string; expiresAt: string } | null;
  },
): EmailContent {
  const links = getEmailLinks(shop.id);
  const entitlement = input.entitlement;
  const expiresLabel = entitlement
    ? formatExpiryDate(entitlement.expiresAt)
    : "";
  const subject = entitlement
    ? `${shop.name} ${entitlement.title}到 ${expiresLabel} 到期`
    : `${shop.name} 好久不見，邀請您回店`;

  const paragraphs: string[] = [];
  if (entitlement) {
    paragraphs.push(
      `您的「${entitlement.title}」將於 ${expiresLabel} 到期，歡迎提前預約使用。`,
    );
  } else {
    paragraphs.push("好久不見，歡迎預約下一次服務，期待再次為您服務。");
  }
  for (const line of input.summaryLines) {
    if (line.trim()) paragraphs.push(line.trim());
  }

  return buildContent(shop, subject, {
    heading: entitlement ? "權益到期提醒" : "好久不見",
    intro: `${input.customerName} 您好，好久不見，想邀請您回店走走`,
    paragraphs,
    primaryButton: {
      label: "線上預約",
      url: links.services,
    },
    footerNote: "如需協助安排時段，歡迎直接回覆此信與店家聯繫。",
  });
}

export function renderDepositConfirmedEmail(
  shop: EmailShop,
  input: {
    customerName: string;
    serviceName: string;
    startsAt: string;
    depositAmount: number;
  },
): EmailContent {
  const links = getEmailLinks(shop.id);
  const when = formatTaipeiDateTime(input.startsAt);
  return buildContent(shop, `${shop.name} 旺季訂金已確認`, {
    heading: "訂金已確認",
    intro: `${input.customerName} 您好，已收到您的旺季訂金`,
    rows: [
      { label: "服務", value: input.serviceName },
      { label: "預約時間", value: when.dateTime },
      {
        label: "訂金金額",
        value: `NT$ ${input.depositAmount.toLocaleString("zh-TW")}`,
      },
    ],
    primaryButton: { label: "查看我的預約", url: links.myBookings },
    footerNote: "訂金將於到店結帳時全額折抵，期待與您見面。",
  });
}

export function renderDepositWaivedEmail(
  shop: EmailShop,
  input: {
    customerName: string;
    serviceName: string;
    startsAt: string;
    depositAmount: number;
  },
): EmailContent {
  const links = getEmailLinks(shop.id);
  const when = formatTaipeiDateTime(input.startsAt);
  return buildContent(shop, `${shop.name} 店家已為您免收訂金，預約成立`, {
    heading: "訂金已免收，預約成立",
    intro: `${input.customerName} 您好，店家已為您免收訂金，預約成立`,
    rows: [
      { label: "服務", value: input.serviceName },
      { label: "預約時間", value: when.dateTime },
      {
        label: "原訂金",
        value: `NT$ ${input.depositAmount.toLocaleString("zh-TW")}（已免收）`,
      },
    ],
    paragraphs: ["您的預約已保留，不需再匯款訂金，請準時到店。"],
    primaryButton: { label: "查看我的預約", url: links.myBookings },
    footerNote: "期待與您見面，如有疑問歡迎直接回覆此信。",
  });
}

export function renderDepositRejectedEmail(
  shop: EmailShop,
  input: {
    customerName: string;
    serviceName: string;
    startsAt: string;
    newDueAt: string;
    appointmentId: string;
  },
): EmailContent {
  const links = getEmailLinks(shop.id);
  const when = formatTaipeiDateTime(input.startsAt);
  const due = formatTaipeiDateTime(input.newDueAt);
  return buildContent(shop, `${shop.name} 訂金末五碼核對未成功，請重新確認`, {
    heading: "訂金末五碼待確認",
    intro: `${input.customerName} 您好，我們暫時查不到您填寫的匯款款項`,
    rows: [
      { label: "服務", value: input.serviceName },
      { label: "預約時間", value: when.dateTime },
      { label: "新匯款期限", value: due.dateTime },
    ],
    paragraphs: ["請確認匯款帳號末五碼是否正確，並重新送出核對。"],
    primaryButton: {
      label: "重新填寫末五碼",
      url: links.bookingSuccess(input.appointmentId),
    },
    footerNote: "請於新期限內完成確認，逾時預約將自動取消。",
  });
}

export function renderDepositExpiredEmail(
  shop: EmailShop,
  input: {
    customerName: string;
    serviceName: string;
    startsAt: string;
    depositAmount: number;
  },
): EmailContent {
  const links = getEmailLinks(shop.id);
  const when = formatTaipeiDateTime(input.startsAt);
  return buildContent(shop, `${shop.name} 旺季訂金逾期，預約已自動取消`, {
    heading: "預約已自動取消",
    intro: `${input.customerName} 您好，您的旺季預約未於期限內完成訂金匯款，已自動取消`,
    rows: [
      { label: "服務", value: input.serviceName },
      { label: "原預約時間", value: when.dateTime },
      {
        label: "訂金",
        value: `NT$ ${input.depositAmount.toLocaleString("zh-TW")}`,
      },
    ],
    paragraphs: ["原時段已釋放，歡迎重新預約其他時間。"],
    primaryButton: { label: "重新預約", url: links.services },
    footerNote: "造成不便敬請見諒，如有疑問歡迎直接回覆此信。",
  });
}

export function renderWaitlistOfferEmail(
  shop: EmailShop,
  input: {
    customerName: string;
    serviceName: string;
    offeredStart: string;
    staffName: string;
    claimDeadline: string;
    claimToken: string;
  },
): EmailContent {
  const links = getEmailLinks(shop.id);
  const when = formatTaipeiDateTime(input.offeredStart);
  const deadline = formatTaipeiDateTime(input.claimDeadline);
  return buildContent(
    shop,
    `${shop.name} 候補有空位了：${when.dateTime} ${input.serviceName}`,
    {
      heading: "有空位了！",
      intro: `${input.customerName} 您好，您候補的時段釋出名額了`,
      rows: [
        { label: "服務", value: input.serviceName },
        { label: "時間", value: when.dateTime },
        { label: "美容師", value: input.staffName || "未指定" },
        { label: "認領期限", value: deadline.dateTime },
      ],
      paragraphs: ["請於期限內點擊下方按鈕確認，逾時將自動釋出給下一位候補。"],
      primaryButton: {
        label: "我要預約這個時段",
        url: links.waitlistClaim(input.claimToken),
      },
      footerNote: "旺季期間認領後需依訂金流程完成訂金。",
    },
  );
}

export function renderWalletEmail(
  shop: EmailShop,
  input: {
    customerName: string;
    changes: WalletChangePayload[];
    note: string;
  },
): EmailContent {
  const links = getEmailLinks(shop.id);
  const subject = `${shop.name} 錢包餘額異動通知`;
  const rows: EmailRow[] = input.changes.map((change) => ({
    label: WALLET_ACCOUNT_LABELS[change.account] ?? change.account,
    value: `${formatLedgerChange(change.account, change.changeAmount)}（餘額 ${formatWalletAmount(change.account, change.balanceAfter)}）`,
  }));
  return buildContent(shop, subject, {
    heading: "錢包餘額異動",
    intro: `${input.customerName} 您好，您的會員錢包有以下異動`,
    rows,
    primaryButton: {
      label: "查看我的預約",
      url: links.myBookings,
    },
    footerNote: [
      input.note ? `說明：${input.note}` : "",
      "如對餘額異動有疑問，請與店家聯繫確認。",
    ]
      .filter(Boolean)
      .join(" "),
  });
}

