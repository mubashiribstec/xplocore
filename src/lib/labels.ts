import type { InventoryItem } from '../types.ts';
import { html, printDocument, raw } from './html.ts';
import { companyName, settingsNow } from './settings.ts';

export const LABEL_SIZES = { sheet: 'A4 sheet, 24 labels of 70 × 37 mm', roll: 'Label printer, 62 × 29 mm' };
export type LabelSize = keyof typeof LABEL_SIZES;

/** What the code on a label says: the address of the asset, so any phone camera opens it. */
export const assetAddress = (id: string) => new URL(`#/items/${encodeURIComponent(id)}`, settingsNow().public_url || window.location.origin + window.location.pathname).href;
/** The asset tag in a scanned code. Other codes (a serial number) are returned as they are. */
export const tagOf = (code: string) => { const m = code.trim().match(/\/items\/([^/?#\s]+)/); try { return m ? decodeURIComponent(m[1]) : code.trim(); } catch { return code.trim(); } };

const STYLES: Record<LabelSize, string> = {
  sheet: '@page{size:A4;margin:0} .l{width:70mm;height:37mm} .all{display:flex;flex-wrap:wrap;align-content:flex-start;width:210mm;padding-top:.5mm}',
  roll: '@page{size:62mm 29mm;margin:0} .l{width:62mm;height:29mm;page-break-after:always}'
};
/** `skip` leaves out labels of a sheet that were used before. False when the browser blocked the window. */
export const printLabels = async (items: Pick<InventoryItem, 'id' | 'name' | 'serial'>[], size: LabelSize, skip = 0) => {
  const QRCode = (await import('qrcode')).default, codes = await Promise.all(items.map(i => QRCode.toDataURL(assetAddress(i.id), { width: 240, margin: 0, errorCorrectionLevel: 'M' })));
  const label = (i: (typeof items)[number], n: number) => html`<div class="l"><img src="${raw(codes[n])}" alt=""><div class="t"><div class="c">${companyName()}</div><div class="n">${i.name}</div><div class="g">${i.id}</div>${raw(i.serial ? html`<div class="c">S/N ${i.serial}</div>` : '')}</div></div>`;
  return printDocument({
    title: `Labels ${items[0]?.id || ''}`,
    styles: `body{margin:0!important} .l{display:flex;align-items:center;gap:3mm;padding:3mm;overflow:hidden;page-break-inside:avoid} .l img{width:23mm;height:23mm;flex:none} .t{min-width:0;line-height:1.25}
      .n{font-size:10.5px;font-weight:700;max-height:2.5em;overflow:hidden} .g{font-size:11px;font-weight:700;font-family:monospace;margin-top:1mm} .c{font-size:8.5px;color:#334155;white-space:nowrap;overflow:hidden;text-overflow:ellipsis} ${STYLES[size]}`,
    body: `<div class="all">${size === 'sheet' ? '<div class="l"></div>'.repeat(Math.max(0, skip) % 24) : ''}${items.map(label).join('')}</div>`
  });
};
