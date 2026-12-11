"use client";

import { useId, useState } from "react";

/**
 * Small single-series charts for the staff dashboard. One hue (brand-500, checked
 * for contrast against white), thin marks with 4px rounded data-ends, hairline
 * grid, a hover/focus tooltip, and a table view so no value depends on hover.
 */

const MARK = "#3a4eb8"; // brand-500
const GRID = "#e2e8f0"; // slate-200
const dayFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const formatDay = (iso: string) => dayFormat.format(new Date(`${iso}T00:00:00Z`));
const formatCount = (n: number) => n.toLocaleString("en-GB");

/** Rounded only at the data end; square at the baseline. */
function columnPath(x: number, y: number, width: number, height: number, radius = 4) {
  if (height <= 0) return "";
  const r = Math.min(radius, width / 2, height);
  return `M${x},${y + height}V${y + r}Q${x},${y} ${x + r},${y}H${x + width - r}Q${x + width},${y} ${x + width},${y + r}V${y + height}Z`;
}

function niceMax(value: number) {
  if (value <= 4) return 4;
  const step = 10 ** Math.floor(Math.log10(value));
  return Math.ceil(value / step) * step;
}

function TableView({ caption, head, rows }: { caption: string; head: [string, string]; rows: [string, number][] }) {
  return (
    <details className="mt-3 text-sm">
      <summary className="cursor-pointer font-medium text-brand-700">Show as table</summary>
      <table className="mt-2 w-full max-w-sm text-left">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-slate-200 text-slate-600">
            <th scope="col" className="py-1 font-medium">{head[0]}</th>
            <th scope="col" className="py-1 text-right font-medium">{head[1]}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label} className="border-b border-slate-100">
              <td className="py-1 text-slate-700">{label}</td>
              <td className="py-1 text-right font-medium tabular-nums text-slate-900">{formatCount(value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

/** Submissions per day: one column per day, from a zero baseline. */
export function DailyColumns({ data, label }: { data: { date: string; count: number }[]; label: string }) {
  const [active, setActive] = useState<number | null>(null);
  const titleId = useId();
  const width = 640;
  const height = 200;
  const pad = { top: 12, right: 8, bottom: 28, left: 32 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const max = niceMax(Math.max(0, ...data.map((d) => d.count)));
  const slot = plotW / Math.max(1, data.length);
  const barW = Math.min(24, slot - 2);
  const ticks = [0, max / 2, max];
  const total = data.reduce((sum, d) => sum + d.count, 0);
  const point = active === null ? null : data[active];

  return (
    <figure className="relative">
      <figcaption id={titleId} className="sr-only">
        {label}: {formatCount(total)} in total.
      </figcaption>
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img" aria-labelledby={titleId} onPointerLeave={() => setActive(null)}>
        {ticks.map((tick) => {
          const y = pad.top + plotH - (tick / max) * plotH;
          return (
            <g key={tick}>
              <line x1={pad.left} x2={width - pad.right} y1={y} y2={y} stroke={GRID} strokeWidth={1} />
              <text x={pad.left - 6} y={y} textAnchor="end" dominantBaseline="middle" className="fill-slate-500 text-[11px]">
                {formatCount(tick)}
              </text>
            </g>
          );
        })}
        {data.map((d, i) => {
          const h = (d.count / max) * plotH;
          const x = pad.left + i * slot + (slot - barW) / 2;
          return (
            <g key={d.date}>
              <path d={columnPath(x, pad.top + plotH - h, barW, h)} fill={MARK} opacity={active === null || active === i ? 1 : 0.45} />
              {/* The hit target is the whole day's slot, taller and wider than the column. */}
              <rect x={pad.left + i * slot} y={pad.top} width={slot} height={plotH} fill="transparent" onPointerEnter={() => setActive(i)} />
              {i % 7 === 0 || i === data.length - 1 ? (
                <text x={pad.left + i * slot + slot / 2} y={height - 8} textAnchor="middle" className="fill-slate-500 text-[11px]">
                  {formatDay(d.date)}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
      {point ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 rounded-lg bg-white px-3 py-2 text-sm shadow-lg ring-1 ring-slate-200"
          style={{ left: `${Math.min(80, ((pad.left + active! * slot) / width) * 100)}%` }}
        >
          <p className="font-semibold text-slate-900 tabular-nums">{formatCount(point.count)}</p>
          <p className="text-xs text-slate-600">{formatDay(point.date)}</p>
        </div>
      ) : null}
      <TableView caption={label} head={["Day", "Submitted"]} rows={data.map((d) => [formatDay(d.date), d.count])} />
    </figure>
  );
}

/** Applications per service: horizontal bars, largest first, value at the tip. */
export function ServiceBars({ data, label }: { data: { name: string; count: number }[]; label: string }) {
  const [active, setActive] = useState<string | null>(null);
  const sorted = [...data].sort((a, b) => b.count - a.count);
  const max = Math.max(1, ...sorted.map((d) => d.count));
  return (
    <figure>
      <figcaption className="sr-only">{label}</figcaption>
      <ul className="flex flex-col gap-3" onPointerLeave={() => setActive(null)}>
        {sorted.map((d) => (
          <li key={d.name} className="grid grid-cols-[minmax(7rem,11rem)_1fr] items-center gap-3 text-sm" onPointerEnter={() => setActive(d.name)}>
            <span className="truncate text-slate-700" title={d.name}>
              {d.name}
            </span>
            <span className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="block h-4 rounded-r transition-opacity"
                style={{
                  width: d.count === 0 ? 0 : `max(4px, ${(d.count / max) * 85}%)`,
                  backgroundColor: MARK,
                  opacity: active === null || active === d.name ? 1 : 0.45,
                }}
              />
              <span className="font-medium tabular-nums text-slate-900">{formatCount(d.count)}</span>
            </span>
          </li>
        ))}
      </ul>
    </figure>
  );
}
