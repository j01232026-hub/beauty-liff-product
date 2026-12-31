export type ShopWebhookState =
  | "active"
  | "inactive"
  | "mismatch"
  | "unconfigured"
  | "error";

export type PlatformShopWebhookStatus = {
  state: ShopWebhookState;
  endpoint: string | null;
  expectedUrl: string;
  active: boolean;
  reason: string | null;
};

export type PlatformRichMenuAutoStatus = {
  ok: boolean;
  palette: string;
  paletteLabel: string;
  richMenuId: string | null;
  error: string | null;
};

export type OnboardingResult = {
  shopId: string;
  shopName: string;
  recipientEmail: string;
  linkToken: string;
  loginUrl: string;
  emailStatus: "pending" | "sent" | "skipped" | "failed";
  emailDetail: string;
  lineOaId?: string;
  webhookStatus?: PlatformShopWebhookStatus;
  richMenuStatus?: PlatformRichMenuAutoStatus;
};

export type OnboardingFormState = {
  ok: boolean;
  error: string | null;
  result: OnboardingResult | null;
};

export type OnboardingSendEmailResult = {
  ok: boolean;
  error: string | null;
  emailStatus: "sent" | "skipped" | "failed" | null;
  emailDetail: string;
  recipientEmail: string;
};

export type ActivateKeyState = {
  error: string | null;
  ok?: boolean;
};

export type ShopSetupState = {
  error: string | null;
  ok?: boolean;
  redirectTo?: string;
};

export type PlatformShopResult = {
  ok: boolean;
  error: string | null;
  message: string | null;
};

export type PlatformWebhookSetupResult = {
  ok: boolean;
  error: string | null;
  message: string | null;
  status: PlatformShopWebhookStatus;
};

export type PlatformRegenerateKeyState = {
  ok: boolean;
  error: string | null;
  result: OnboardingResult | null;
};
