import type { ReactElement } from "react";

/** Inline SVG bar charts following this project's dataviz skill: thin marks
 * (bars capped at 24px thick), 4px rounded data-ends square at the baseline,
 * a 2px surface gap between bars, hairline recessive gridlines/baseline, and
 * text in muted/secondary ink — never the series color. This app has no
 * dark mode (every existing page is light-only), so there's no dark variant
 * to carry here. */

const BASELINE = "#c3c2b7";
const MUTED_TEXT = "#898781";
const PRIMARY_TEXT = "#0b0b0b";
const BAR_THICKNESS = 20;
const GAP = 2;

/** The dataviz skill's own validated default categorical slots 1-4 (blue,
 * orange, aqua, yellow) — passes the adjacent-pair CVD/contrast checks for a
 * fixed-order bar list of up to 4 series. Used for payment-method identity;
 * everywhere else in this file is a single series, which needs no legend and
 * just takes slot 1. */
export const CATEGORICAL_PALETTE = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100"];
const SINGLE_SERIES_HUE = CATEGORICAL_PALETTE[0]!;

function formatCompact(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return value.toLocaleString();
}

/**
 * One series, N categories, drawn as horizontal bars — payment methods,
 * branch comparisons. Values are labeled directly at each bar's tip (safe
 * here since N is always small, 2-6 categories), which also doubles as the
 * contrast "relief" the skill requires for the lighter categorical slots.
 */
export function HorizontalBarChart({
  data,
  colors,
  valueFormatter = formatCompact,
}: {
  data: { label: string; value: number }[];
  colors?: string[];
  valueFormatter?: (value: number) => string;
}): ReactElement {
  const max = Math.max(1, ...data.map((d) => d.value));
  const rowHeight = BAR_THICKNESS + 18;

  if (data.length === 0 || max === 0) {
    return <p className="text-sm text-slate-400">No data for this period yet.</p>;
  }

  return (
    <div className="flex flex-col" style={{ gap: GAP + 10 }}>
      {data.map((row, index) => {
        const widthPercent = (row.value / max) * 100;
        const color = colors?.[index] ?? SINGLE_SERIES_HUE;
        return (
          <div key={row.label} style={{ height: rowHeight }} className="flex flex-col justify-center">
            <div className="mb-1 flex items-baseline justify-between text-xs">
              <span style={{ color: PRIMARY_TEXT }} className="font-medium">
                {row.label}
              </span>
              <span style={{ color: MUTED_TEXT }} className="tabular-nums">
                {valueFormatter(row.value)}
              </span>
            </div>
            <svg width="100%" height={BAR_THICKNESS} role="img" aria-label={`${row.label}: ${valueFormatter(row.value)}`}>
              <rect x={0} y={0} width="100%" height={BAR_THICKNESS} rx={4} fill={BASELINE} opacity={0.15} />
              <rect x={0} y={0} width={`${Math.max(widthPercent, 2)}%`} height={BAR_THICKNESS} rx={4} fill={color} />
            </svg>
          </div>
        );
      })}
    </div>
  );
}

/**
 * One series across an ordered x-axis (hour of day) — sales-by-hour. 24
 * narrow columns; with that many marks, per-bar labels would be chaos (the
 * skill's own "label selectively" rule), so only the tallest column and the
 * hovered one show a value, via a native title tooltip; every column stays
 * reachable at the axis.
 */
export function VerticalBarChart({
  data,
  height = 160,
  valueFormatter = formatCompact,
}: {
  data: { label: string; value: number }[];
  height?: number;
  valueFormatter?: (value: number) => string;
}): ReactElement {
  const max = Math.max(1, ...data.map((d) => d.value));
  const peakIndex = data.reduce((best, d, i) => (d.value > (data[best]?.value ?? -1) ? i : best), 0);

  if (data.every((d) => d.value === 0)) {
    return <p className="text-sm text-slate-400">No data for this period yet.</p>;
  }

  return (
    <div className="flex items-end gap-[2px]" style={{ height: height + 28 }}>
      {data.map((bar, index) => {
        const barHeight = Math.max((bar.value / max) * height, bar.value > 0 ? 3 : 0);
        return (
          <div key={bar.label} className="flex flex-1 flex-col items-center justify-end" style={{ height: height + 28 }} title={`${bar.label}: ${valueFormatter(bar.value)}`}>
            {index === peakIndex && bar.value > 0 && (
              <span className="mb-1 text-[10px] tabular-nums" style={{ color: MUTED_TEXT }}>
                {valueFormatter(bar.value)}
              </span>
            )}
            <svg width="100%" height={height - (index === peakIndex ? 16 : 0)}>
              <rect x={0} y={height - barHeight} width="100%" height={barHeight} rx={3} fill={SINGLE_SERIES_HUE} />
            </svg>
            <span className="mt-1 text-[9px]" style={{ color: MUTED_TEXT }}>
              {bar.label}
            </span>
          </div>
        );
      })}
      <div style={{ position: "relative", height: 0, width: 0 }} />
    </div>
  );
}

export function ChartLegend({ items }: { items: { label: string; color: string }[] }): ReactElement {
  return (
    <div className="flex flex-wrap gap-3 text-xs" style={{ color: MUTED_TEXT }}>
      {items.map((item) => (
        <span key={item.label} className="flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: item.color }} />
          {item.label}
        </span>
      ))}
    </div>
  );
}
