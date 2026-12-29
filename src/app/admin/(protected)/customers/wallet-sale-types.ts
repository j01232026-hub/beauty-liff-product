export type SalePaymentMethod = "cash" | "line_pay" | "transfer" | "card";

export type WalletSaleInput =
  | {
      mode: "topup";
      customerId: string;
      amount: number;
      bonusType: "cash" | "voucher";
      bonus: number;
      paymentMethod: SalePaymentMethod;
      planLabel?: string;
    }
  | {
      mode: "course";
      customerId: string;
      serviceId: string;
      purchasedSessions: number;
      giftSessions: number;
      unitPrice: number;
      paymentMethod: SalePaymentMethod;
    }
  | {
      mode: "opening";
      customerId: string;
      storedValue: number;
      productVoucher: number;
      courseSessions: number;
      note: string;
    };

export type WalletSaleResult =
  | { ok: true; checkoutId: string | null }
  | { ok: false; error: string };
