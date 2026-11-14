import { InventoryItem, ItemStatus } from '../types.ts';

/** Assets that still exist in the organisation (not sold / scrapped) and are not kit containers. */
export const isActiveAsset = (i: InventoryItem) =>
  i.status !== ItemStatus.SOLD && i.status !== ItemStatus.SCRAPPED && !i.is_kit;
export const isInStock = (i: InventoryItem) => i.status === ItemStatus.AVAILABLE || i.status === ItemStatus.BACKUP;
export const isWithPerson = (i: InventoryItem) => i.status === ItemStatus.ASSIGNED || i.status === ItemStatus.IN_USE;

export interface CategoryStock { category: string; total: number; available: number; onOrder: number; threshold: number; low: boolean }

/** Stock per category. The one definition of "low stock" used by the badge, dashboard and reorder list. */
export const stockByCategory = (items: InventoryItem[]): CategoryStock[] => {
  const map = new Map<string, CategoryStock>();
  for (const i of items) {
    if (!isActiveAsset(i)) continue;
    const category = i.category || 'Uncategorised';
    const slot = map.get(category) || { category, total: 0, available: 0, onOrder: 0, threshold: 0, low: false };
    slot.total++;
    if (isInStock(i)) slot.available++;
    if (i.status === ItemStatus.PURCHASED) slot.onOrder++;
    slot.threshold = Math.max(slot.threshold, Number(i.low_stock_threshold) || 0);
    map.set(category, slot);
  }
  return Array.from(map.values()).map(s => ({ ...s, low: s.threshold > 0 && s.available <= s.threshold }));
};
export const lowStock = (items: InventoryItem[]) => stockByCategory(items).filter(s => s.low);
