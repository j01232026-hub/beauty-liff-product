export type SendEmailInput = {
  to: string;
  subject: string;
  html: string;
  text: string;
  // 顯示名稱使用店家名稱，實際寄件地址取自 EMAIL_FROM
  fromName?: string;
  replyTo?: string;
};

export type SendEmailResult =
  | { status: "sent" }
  | { status: "skipped"; reason: string }
  | { status: "failed"; error: string };

export function isEmailConfigured(): boolean {
  return Boolean(
    process.env.RESEND_API_KEY?.trim() && process.env.EMAIL_FROM?.trim(),
  );
}

// 信件內連結使用的網站網址：優先 NEXT_PUBLIC_APP_URL，其次 Vercel 網址，最後本機
export function getAppUrl(): string {
  const configured =
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    process.env.APP_URL?.trim() ||
    "";
  if (configured) return configured.replace(/\/+$/, "");
  const vercelUrl = process.env.VERCEL_URL?.trim();
  if (vercelUrl) return `https://${vercelUrl.replace(/\/+$/, "")}`;
  return "http://localhost:3000";
}

// EMAIL_FROM 可填純地址或「名稱 <地址>」，寄件地址一律取其中的 Email 部分
export function resolveFromAddress(rawFrom: string): string {
  const trimmed = rawFrom.trim();
  const match = /<([^>]+)>/.exec(trimmed);
  return (match ? match[1] : trimmed).trim();
}

export async function sendEmail(
  input: SendEmailInput,
): Promise<SendEmailResult> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const rawFrom = process.env.EMAIL_FROM?.trim();
  if (!apiKey || !rawFrom) {
    // 未設定寄信服務時不寄信也不報錯，呼叫端會保留通知列為待寄
    return { status: "skipped", reason: "RESEND_API_KEY 或 EMAIL_FROM 未設定" };
  }

  const address = resolveFromAddress(rawFrom);
  const displayName = (input.fromName ?? "").replace(/[\r\n"]/g, " ").trim();
  const from = displayName ? `${displayName} <${address}>` : address;
  const replyTo = input.replyTo?.trim();

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [input.to],
        subject: input.subject,
        html: input.html,
        text: input.text,
        ...(replyTo ? { reply_to: replyTo } : {}),
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      return {
        status: "failed",
        error: `Resend HTTP ${response.status}${detail ? `：${detail.slice(0, 200)}` : ""}`,
      };
    }

    return { status: "sent" };
  } catch (error) {
    return {
      status: "failed",
      error: error instanceof Error ? error.message : "寄信失敗",
    };
  }
}
