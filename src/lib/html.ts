/** Escape text for safe insertion into HTML. */
export const escapeHtml = (value: unknown): string =>
  String(value ?? '').replace(/[&<>"']/g, c => (
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>)[c]
  ));

/** Tagged template: every interpolated value is escaped unless wrapped in raw(). */
export class RawHtml { constructor(public readonly html: string) {} }
export const raw = (s: string) => new RawHtml(s);
export const html = (strings: TemplateStringsArray, ...values: unknown[]): string =>
  strings.reduce((out, s, i) => {
    if (i >= values.length) return out + s;
    const v = values[i];
    const part = Array.isArray(v) ? v.map(x => (x instanceof RawHtml ? x.html : escapeHtml(x))).join('')
      : (v instanceof RawHtml ? v.html : escapeHtml(v));
    return out + s + part;
  }, '');

/**
 * Open a print window for a fragment of (already escaped) HTML.
 * The document contains no script, so nothing user-supplied can run there.
 */
export const printDocument = async ({ title, body, styles = '' }: { title: string; body: string; styles?: string }): Promise<boolean> => {
  const w = window.open('', '_blank', 'width=900,height=700');
  if (!w) return false;
  w.document.open();
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
    *{box-sizing:border-box} body{font-family:Inter,Segoe UI,Arial,sans-serif;color:#0f172a;margin:24px}
    h1{font-size:20px;margin:0 0 4px} h2{font-size:14px;margin:16px 0 8px}
    table{width:100%;border-collapse:collapse;font-size:12px} th,td{border:1px solid #e2e8f0;padding:6px 8px;text-align:left}
    th{background:#f8fafc;text-transform:uppercase;font-size:10px;letter-spacing:.05em}
    .muted{color:#64748b;font-size:11px} .right{text-align:right}
    ${styles}</style></head><body>${body}</body></html>`);
  w.document.close();
  await Promise.all(Array.from(w.document.images).map(img => (img.decode ? img.decode().catch(() => {}) : Promise.resolve())));
  w.focus();
  setTimeout(() => { try { w.print(); } catch { /* window closed */ } }, 150);
  return true;
};
