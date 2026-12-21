export type PortfolioItemView = {
  id: string;
  title: string;
  description: string;
  imageUrl: string;
  width: number;
  height: number;
  tags: string[];
  consent: boolean;
  isPublished: boolean;
  serviceId: string | null;
  staffId: string | null;
  categoryId: string | null;
  createdAt: string;
};

export type PortfolioServiceOption = {
  id: string;
  name: string;
  categoryPath: string;
};

export type PortfolioStaffOption = {
  id: string;
  name: string;
  isActive: boolean;
};

export type PortfolioActionResult =
  | { ok: true; item: PortfolioItemView }
  | { ok: false; error: string };

export type PortfolioSimpleResult = { ok: true } | { ok: false; error: string };
