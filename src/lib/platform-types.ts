export type OnboardingResult = {
  shopId: string;
  shopName: string;
  recipientEmail: string;
  key: string;
  loginUrl: string;
  emailStatus: "sent" | "skipped" | "failed";
  emailDetail: string;
};

export type OnboardingFormState = {
  ok: boolean;
  error: string | null;
  result: OnboardingResult | null;
};

export type ActivateKeyState = {
  error: string | null;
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

export type PlatformRegenerateKeyState = {
  ok: boolean;
  error: string | null;
  result: OnboardingResult | null;
};
