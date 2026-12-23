import { GatePassRecord, InventoryItem } from '../types.ts';
import { html, printDocument } from './html.ts';
import { formatDate, todayYmd } from './dates.ts';

/** Papers people sign: asset handover and gate pass. Both resolve to false when the pop-up was blocked. */
const styles = 'td{padding:9px 12px;font-size:14px} td:first-child{width:35%;color:#475569} .sign{display:flex;gap:48px;margin-top:72px} .sign div{flex:1;border-top:1px solid #0f172a;padding-top:6px;font-size:12px}';

export const printHandover = (item: InventoryItem, holder: { name: string; department?: string | null }, company: string) => printDocument({
  title: `Handover ${item.id}`, styles,
  body: html`<h1>${company}</h1><p class="muted">Asset handover · ${formatDate(item.assignmentDate || todayYmd())}</p>
    <table>
      <tr><td>Asset</td><td><b>${item.name}</b></td></tr>
      <tr><td>Asset tag</td><td>${item.id}</td></tr>
      <tr><td>Serial number</td><td>${item.serial || '—'}</td></tr>
      <tr><td>Model</td><td>${item.model || '—'}</td></tr>
      <tr><td>Given to</td><td><b>${holder.name}</b>${holder.department ? `, ${holder.department}` : ''}</td></tr>
    </table>
    <p>I have received this asset in good working order. I will take care of it, use it for work, and return it when asked or when I leave the company.</p>
    <div class="sign"><div>Received by: ${holder.name}</div><div>Handed over by</div><div>Date</div></div>`
});

export const printGatePass = (r: GatePassRecord, company: string) => printDocument({
  title: `Gate pass ${r.id}`, styles,
  body: html`<h1>${company}</h1><p class="muted">Gate pass ${r.id} · ${r.type === 'OUT' ? 'going out' : 'coming in'}</p>
    <table>
      <tr><td>Asset</td><td><b>${r.itemName}</b> (${r.itemId})</td></tr>
      <tr><td>Carried by</td><td><b>${r.personName}</b>${r.contact ? `, ${r.contact}` : ''}</td></tr>
      <tr><td>Date and time</td><td>${formatDate(r.date)}${r.time ? ` ${r.time}` : ''}</td></tr>
      <tr><td>Reason</td><td>${r.reason || '—'}</td></tr>
      <tr><td>Expected back</td><td>${formatDate(r.expectedReturn, 'Not returning')}</td></tr>
    </table>
    <div class="sign"><div>Authorised by</div><div>Carried by: ${r.personName}</div><div>Security</div></div>`
});
