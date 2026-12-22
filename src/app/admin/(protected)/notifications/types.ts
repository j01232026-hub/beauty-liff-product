export type AdminPendingNotificationItem = {
  id: string;
  customerName: string;
  customerPhone: string;
  customerLineBound: boolean;
  kind: string;
  kindLabel: string;
  content: string;
  createdAt: string;
  error: string | null;
  sendAttempts: number;
};

export type AdminLineLogItem = {
  id: string;
  customerName: string;
  kindLabel: string;
  content: string;
  status: "sent" | "failed";
  error: string | null;
  operator: string | null;
  createdAt: string;
};

export type MonthlyUsageView = {
  ok: boolean;
  sent: number;
  limit: number;
  remaining: number;
  error?: string;
};
