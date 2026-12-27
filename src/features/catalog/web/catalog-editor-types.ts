export type Category = {
  id: string;
  name: string;
  status: "draft" | "active" | "archived";
  version: number;
};
export type MediaValue = { assetId: string | null; publicUrl: string | null };
export type Item = {
  id: string;
  categoryId: string;
  name: string;
  description?: string | null;
  price: string;
  currency: string;
  itemType?: "unit" | "weighted";
  imageAssetId?: string | null;
  videoAssetId?: string | null;
  imageUrl?: string | null;
  videoUrl?: string | null;
  barcode?: string | null;
  isGeneric?: boolean;
  genericIcon?: string | null;
  trackStock?: boolean;
  stockQuantity?: number;
  addonGroupIds?: string[];
  status: "draft" | "active" | "unavailable" | "archived";
  version: number;
};
export type AddonOption = {
  id: string;
  name: string;
  description?: string | null;
  imageAssetId?: string | null;
  imageUrl?: string | null;
  priceDelta: string;
  status: string;
  sortOrder?: number;
};
export type AddonGroup = {
  id: string;
  name: string;
  minSelected: number;
  maxSelected: number;
  status: string;
  version: number;
  options: AddonOption[];
};
export type Combo = {
  id: string;
  categoryId: string;
  name: string;
  description?: string | null;
  price: string;
  currency: string;
  imageAssetId?: string | null;
  imageUrl?: string | null;
  status: string;
  version: number;
  addonGroupIds?: string[];
  items: { itemId: string; itemName: string; quantity: number }[];
};

export type Props = {
  tenantId: string;
  initialCategories: Category[];
  initialItems: Item[];
  initialAddonGroups?: AddonGroup[];
  initialCombos?: Combo[];
  isReadOnly?: boolean;
  preset?: "gastronomy" | "express_retail";
};
