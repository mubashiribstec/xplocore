import React, { useLayoutEffect, useRef, useState } from 'react';
import { settingsNow } from '../lib/settings.ts';
import { Card, IconButton, TableWrap } from './ui.tsx';

/*
 * The charts of the overviews. They follow one set of rules: a size has one
 * colour, series have their colours in a fixed order (checked for colour-blind
 * readers on both backgrounds, see styles/dark.css), text is never coloured,
 * and every number can also be read in a table.
 */
const SERIES = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)'];
/** Colours of two series when the second one is a problem, such as coming late. */
export const WITH_PROBLEM = [SERIES[0], SERIES[2]];
const whole = (n: number) => Math.round(n).toLocaleString();
/** 1,284 · 12.9K · 4.2M */
export const short = (n: number) => (Math.abs(n) < 10000 ? whole(n) : new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n));
/** An amount that fits into a small tile: Rs. 4.2M */
export const shortMoney = (n: number) => `${settingsNow().currency_symbol || 'Rs.'} ${short(n)}`;

export interface Line { name?: string; value: string; color?: string }
/** The numbers under the pointer. Values first, because the reader already knows what is looked at. */
const Tip: React.FC<{ x: number; width: number; top?: number; bottom?: number; title: string; lines: Line[] }> = ({ x, width, top, bottom, title, lines }) => (
  <div className="absolute z-10 pointer-events-none rounded-lg border border-slate-200 bg-white shadow-lg px-3 py-2 text-xs whitespace-nowrap" style={{ top, bottom, ...(x > width / 2 ? { right: width - x + 12 } : { left: x + 12 }) }}>
    <p className="text-slate-500 mb-1">{title}</p>
    {lines.map((l, i) => <p key={i} className="flex items-center gap-2 leading-5">{l.color && <span className="w-3 h-0.5 rounded-full" style={{ background: l.color }}></span>}<b className="font-semibold text-slate-900">{l.value}</b>{l.name && <span className="text-slate-600">{l.name}</span>}</p>)}
  </div>
);
const useWidth = () => {
  const ref = useRef<HTMLDivElement>(null), [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current!, read = () => setWidth(el.clientWidth), o = new ResizeObserver(read);
    read(); o.observe(el);
    return () => o.disconnect();
  }, []);
  return [ref, width] as const;
};

/** Frame of a chart: what it shows, the names of its colours, and the same numbers as a table on request. */
export const ChartCard: React.FC<{ title: string; sub?: string; names?: string[]; colors?: string[]; head: string[]; rows: (string | number)[][]; className?: string; children: React.ReactNode }> = ({ title, sub, names, colors = SERIES, head, rows, className, children }) => {
  const [table, setTable] = useState(false);
  return (
    <Card className={className} title={<span>{title}{sub && <span className="block text-xs font-normal text-slate-500 mt-0.5">{sub}</span>}</span>}
      actions={rows.length > 0 && <IconButton icon={table ? 'fa-chart-simple' : 'fa-table'} label={`${title}: show as a ${table ? 'chart' : 'table'}`} onClick={() => setTable(!table)} />}>
      {!rows.length ? <p className="text-sm text-slate-500">Nothing to show yet.</p> : table ? (
        <TableWrap stack={false} label={title} className="max-h-80 overflow-y-auto -m-5 !w-auto">
          <table className="data-table">
            <thead><tr>{head.map((h, i) => <th key={h} className={i ? 'num' : ''}>{h}</th>)}</tr></thead>
            <tbody>{rows.map((r, i) => <tr key={i}>{r.map((v, k) => <td key={k} className={k ? 'num' : 'font-semibold text-slate-800'}>{typeof v === 'number' ? v.toLocaleString() : v}</td>)}</tr>)}</tbody>
          </table>
        </TableWrap>
      ) : (
        <>
          {names && names.length > 1 && <ul className="flex flex-wrap gap-x-4 gap-y-1 mb-4 text-xs text-slate-600">{names.map((n, i) => <li key={n} className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: colors[i] }} aria-hidden="true"></span>{n}</li>)}</ul>}
          {children}
        </>
      )}
    </Card>
  );
};

export interface Bar { key: string; label: string; values: number[]; /** Further lines for the pointer. */ more?: Line[]; onClick?: () => void }
const FEW = 8;
/** Sizes side by side. Several values of one bar stand next to each other in it. The first eight are drawn, the others are added up in a line of text. */
export const Bars: React.FC<{ bars: Bar[]; names: string[]; format?: (n: number) => string }> = ({ bars: given, names, format = whole }) => {
  const [box, width] = useWidth(), [at, setAt] = useState<{ i: number; x: number } | null>(null);
  const bars = given.length > FEW + 1 ? given.slice(0, FEW) : given, sizes = given.map(b => b.values.reduce((a, v) => a + v, 0)), sums = sizes.slice(0, bars.length), rest = sizes.slice(bars.length);
  const max = Math.max(1, ...sums), all = sizes.reduce((a, v) => a + v, 0) || 1, ROW = 32;
  const show = (i: number) => (e: React.PointerEvent | React.FocusEvent) => setAt({ i, x: 'clientX' in e ? e.clientX - box.current!.getBoundingClientRect().left : width / 2 });
  const lines = (b: Bar, sum: number): Line[] => [...(names.length > 1 ? b.values.map((v, k) => ({ name: names[k], value: format(v), color: SERIES[k] })) : [{ name: names[0], value: format(sum) }]), { name: 'of all', value: `${Math.round((sum / all) * 100)} %` }, ...(b.more || [])];
  return (
    <div ref={box} className="relative" onPointerLeave={() => setAt(null)}>
      <ul>
        {bars.map((b, i) => {
          const last = b.values.reduce((a, v, k) => (v ? k : a), 0);
          const body = (
            <>
              <span className="w-[34%] max-w-44 shrink-0 truncate text-sm text-slate-700" title={b.label}>{b.label}</span>
              <span className="flex-1 min-w-0 flex items-center gap-2">
                <span className="flex gap-0.5 h-4" style={{ width: `calc((100% - 3.25rem) * ${sums[i] / max})` }} aria-hidden="true">
                  {b.values.map((v, k) => v > 0 && <span key={k} className={`h-full min-w-0.5 transition-opacity ${k === last ? 'rounded-r' : ''} ${at && at.i !== i ? 'opacity-60' : ''}`} style={{ background: SERIES[k], flex: `${v} 1 0%` }}></span>)}
                </span>
                <span className="text-xs font-semibold text-slate-800">{format(sums[i])}</span>
              </span>
            </>
          );
          const cls = 'w-full h-8 flex items-center gap-3 text-left';
          return <li key={b.key} onPointerMove={show(i)}>{b.onClick ? <button type="button" onClick={b.onClick} onFocus={show(i)} onBlur={() => setAt(null)} className={`${cls} group hover:[&>span:first-child]:underline`}>{body}</button> : <div className={cls}>{body}</div>}</li>;
        })}
      </ul>
      {rest.length > 0 && <p className="text-xs text-slate-500 mt-2">and {rest.length} more with {format(rest.reduce((a, v) => a + v, 0))} together</p>}
      {at && bars[at.i] && <Tip x={at.x} width={width} title={bars[at.i].label} lines={lines(bars[at.i], sums[at.i])} {...(at.i < bars.length / 2 ? { top: (at.i + 1) * ROW } : { bottom: (bars.length - at.i) * ROW + (rest.length ? 24 : 0) })} />}
    </div>
  );
};

/** Round steps for the scale, whole numbers only. */
const scale = (low: number, high: number): number[] => {
  const span = Math.max(high - low, 1) / 4, p = 10 ** Math.floor(Math.log10(span)), step = Math.max(1, [1, 2, 5, 10].map(n => n * p).find(s => s >= span) || 1);
  const out = [Math.floor(low / step) * step];
  while (out[out.length - 1] < high || out.length < 2) out.push(out[out.length - 1] + step);
  return out;
};
export interface Point { label: string; /** In full, for the pointer. */ title: string; values: number[]; more?: Line[] }
/** How something changes: columns for amounts per month or day, a line for a level such as the number of staff. */
export const TimeChart: React.FC<{ about: string; points: Point[]; names: string[]; colors?: string[]; line?: boolean; format?: (n: number) => string; axis?: (n: number) => string }> = ({ about, points, names, colors = SERIES, line, format = whole, axis = short }) => {
  const [box, width] = useWidth(), [at, setAt] = useState<number | null>(null);
  const H = 208, TOP = 20, FOOT = 24, sums = points.map(p => p.values.reduce((a, v) => a + v, 0)), high = Math.max(...sums), low = Math.min(...sums);
  const marks = line ? scale(Math.max(0, low - (high - low < 4 ? 2 : 0)), high + (high - low < 4 ? 2 : 0)) : scale(0, high), min = marks[0], max = marks[marks.length - 1];
  const long = Math.max(...points.map(p => p.label.length)), left = Math.max(...marks.map(m => axis(m).length)) * 7.5 + 12, band = Math.max(0, width - left - (long > 3 ? 14 : 4)) / points.length;
  const x = (i: number) => left + band * (i + 0.5), y = (v: number) => TOP + (H - TOP - FOOT) * (1 - (v - min) / (max - min));
  const every = Math.max(1, Math.ceil((long * 6.5 + 8) / (band || 1))), w = Math.min(24, band * 0.64), end = points.length - 1, top = sums.indexOf(high);
  const near = (e: React.PointerEvent) => setAt(Math.max(0, Math.min(end, Math.floor((e.clientX - box.current!.getBoundingClientRect().left - left) / band))));
  const onKey = (e: React.KeyboardEvent) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); setAt(a => Math.max(0, Math.min(end, (a ?? end) + (e.key === 'ArrowLeft' ? -1 : 1)))); } };
  const label = (i: number) => { const t = format(sums[i]), half = t.length * 3.6; return <text key={`v${i}`} x={Math.min(x(i), width - half)} y={y(sums[i]) - (line ? 12 : 6)} textAnchor="middle" className="fill-slate-800 text-[11px] font-semibold">{t}</text>; };
  const named = line ? [end] : [top, ...(Math.abs(end - top) * band > (format(sums[end]).length + format(high).length) * 3.8 && sums[end] ? [end] : [])];
  return (
    <div ref={box} className="relative" style={{ height: H }} onPointerMove={near} onPointerDown={near} onPointerLeave={() => setAt(null)}>
      {band > 0 && (
        <svg width={width} height={H} role="img" aria-label={about} tabIndex={0} onKeyDown={onKey} onFocus={() => setAt(a => a ?? end)} onBlur={() => setAt(null)} className="block rounded-lg">
          {marks.map(m => <g key={m}><line x1={left} x2={left + band * points.length} y1={y(m)} y2={y(m)} stroke="var(--chart-grid)" /><text x={left - 8} y={y(m) + 4} textAnchor="end" className="fill-slate-500 text-[11px] tabular-nums">{axis(m)}</text></g>)}
          {points.map((p, i) => (end - i) % every === 0 && <text key={i} x={x(i)} y={H - 6} textAnchor="middle" className="fill-slate-500 text-[11px]">{p.label}</text>)}
          {line ? (
            <>
              {at !== null && <line x1={x(at)} x2={x(at)} y1={TOP} y2={H - FOOT} stroke="var(--color-slate-400)" />}
              <path d={points.map((_, i) => `${i ? 'L' : 'M'}${x(i)},${y(sums[i])}`).join('')} fill="none" stroke={SERIES[0]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              {[end, ...(at !== null && at !== end ? [at] : [])].map(i => <circle key={i} cx={x(i)} cy={y(sums[i])} r={5} fill={SERIES[0]} stroke="var(--surface)" strokeWidth={2} />)}
            </>
          ) : points.map((p, i) => {
            const last = p.values.reduce((a, v, k) => (v ? k : a), 0);
            let from = 0;
            return <g key={i} opacity={at === null || at === i ? 1 : 0.6}>{p.values.map((v, k) => {
              const bottom = y(from) - (from ? 2 : 0), t = Math.min(y(from + v), bottom - 1), l = x(i) - w / 2, r = k === last ? Math.min(4, bottom - t, w / 2) : 0;
              from += v;
              return v > 0 && <path key={k} fill={colors[k]} d={`M${l},${bottom}V${t + r}Q${l},${t} ${l + r},${t}H${l + w - r}Q${l + w},${t} ${l + w},${t + r}V${bottom}Z`} />;
            })}</g>;
          })}
          {high > 0 && named.map(label)}
        </svg>
      )}
      {at !== null && points[at] && <Tip x={x(at)} width={width} top={4} title={points[at].title} lines={[...points[at].values.map((v, k) => ({ name: names[k], value: format(v), color: names.length > 1 ? colors[k] : undefined })), ...(points[at].more || [])]} />}
    </div>
  );
};
