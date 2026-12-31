import { InventoryItem, ItemStatus, LookupOption } from '../types.ts';
import { todayYmd, toYmd } from './dates.ts';
import { lookupsOf } from './lists.ts';

/** Sold, scrapped or lost: no longer in the register. */
export const isGone = (i: Pick<InventoryItem, 'status'>) => [ItemStatus.SOLD, ItemStatus.SCRAPPED, ItemStatus.LOST].includes(i.status);
/** Assets that still exist in the organisation and are not kit containers. */
export const isActiveAsset = (i: InventoryItem) => !isGone(i) && !i.is_kit;
export const isInStock = (i: InventoryItem) => i.status === ItemStatus.AVAILABLE || i.status === ItemStatus.BACKUP;
export const isWithPerson = (i: InventoryItem) => i.status === ItemStatus.ASSIGNED || i.status === ItemStatus.IN_USE;

export interface CategoryStock { category: string; label: string; total: number; available: number; onOrder: number; /** Remind at this number or fewer; null = never. */ threshold: number | null; low: boolean }

/**
 * Stock per category. The one definition of "low stock" used by the badge, the
 * overview and the reorder list. The smallest wanted number is set per category
 * under Lists and fields; a category with nothing left counts as well.
 */
export const stockByCategory = (items: InventoryItem[], categories: LookupOption[] = lookupsOf('ASSET_CATEGORY')): CategoryStock[] => {
  const slot = (category: string, label = category, threshold: number | null = null): CategoryStock => ({ category, label, total: 0, available: 0, onOrder: 0, threshold, low: false });
  const map = new Map(categories.map(c => [c.value, slot(c.value, c.label, c.min_stock ?? null)]));
  for (const i of items) {
    if (!isActiveAsset(i)) continue;
    const category = i.category || 'Uncategorised', s = map.get(category) || slot(category);
    s.total++;
    if (isInStock(i)) s.available++;
    if (i.status === ItemStatus.PURCHASED) s.onOrder++;
    map.set(category, s);
  }
  return Array.from(map.values()).filter(s => s.total || s.threshold !== null).map(s => ({ ...s, low: s.threshold !== null && s.available <= s.threshold }));
};
export const lowStock = (items: InventoryItem[], categories?: LookupOption[]) => stockByCategory(items, categories).filter(s => s.low);
/** Value today: the price less the yearly loss, counted in whole months like in the reports. */
export const bookValue = (i: InventoryItem): number => {
  const cost = Number(i.cost) || 0, bought = toYmd(i.purchaseDate), today = todayYmd();
  if (isGone(i)) return 0;
  if (!bought || bought > today) return cost;
  const [y, m, d] = bought.split('-').map(Number), [y2, m2, d2] = today.split('-').map(Number), months = Math.max(0, (y2 - y) * 12 + m2 - m - (d2 < d ? 1 : 0));
  return Math.round(cost * Math.max(0, 1 - ((Number(i.depreciation_rate_yearly) || 0) / 100) * (months / 12)) * 100) / 100;
};
