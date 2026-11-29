"use client";
import { useState } from "react";
import { SwapFilterLink } from "./SwapFilterLink";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  ResponsiveContainer,
  ReferenceLine,
} from "recharts";
import { TokenChainIcon } from "@/components/TokenChainIcon";
import { ChartCard } from "@/components/network/ChartCard";
import { ChartTooltip } from "@/components/charts/ChartTooltip";
import { useTheme } from "@/contexts/ThemeContext";
import { getChartColors, getChartTooltipStyle } from "@/lib/chart-theme";
import { Analytics, CHAINS, Unit, href, value } from "./model";
import { formatNative, nativeSymbol } from "./format";
import { objectRowsCsv } from "@/components/charts/PanelShareControl";
import { PeriodPillTags } from "@/components/ui/PeriodPillTags";

export function ChainFlowOverview({
  flows,
  tokenFlows,
  unit,
  period,
}: {
  flows: Analytics["flows"];
  tokenFlows: Analytics["tokenFlows"];
  unit: Unit;
  period: string;
}) {
  const [group, setGroup] = useState<"chains" | "tokens">("chains");
  const [showAll, setShowAll] = useState(false);
  const [metric, setMetric] = useState<"volume" | "count">("volume");
  const { theme } = useTheme();
  const colors = getChartColors(theme);
  type TokenFlow = NonNullable<Analytics["tokenFlows"]>[number];
  // Native amounts only add when they share one token, so a chain row lists
  // its tokens separately rather than summing BTC with USDC.
  const nativesFor = (chain: string) =>
    (tokenFlows || [])
      .filter((t) => t.chain === chain)
      .sort((a, b) => b.swaps - a.swaps);
  const grouped =
    group === "chains"
      ? flows.map((f) => ({
          ...f,
          token: f.chain,
          asset: null as string | null,
          label: CHAINS[f.chain] || f.chain,
          natives: nativesFor(f.chain),
        }))
      : (tokenFlows || []).map((f) => ({
          ...f,
          label: `${f.token} · ${CHAINS[f.chain] || f.chain}`,
          natives: [f] as TokenFlow[],
        }));
  const nativeLine = (
    natives: TokenFlow[],
    side: "inflow_native" | "outflow_native",
  ) => {
    const known = natives.filter((t) => t[side] != null && Number(t[side]) > 0);
    if (!known.length) return null;
    const shown = known
      .slice(0, 3)
      .map((t) => formatNative(Number(t[side]), t.token))
      .join(" · ");
    return known.length > 3 ? `${shown} · +${known.length - 3} more` : shown;
  };
  const rows = grouped
    .map((f) => ({
      ...f,
      key: JSON.stringify([f.chain, f.token, f.asset]),
      incoming:
        metric === "count"
          ? f.buy_swaps
          : f[`inflow_${unit}`] == null
            ? null
            : Number(f[`inflow_${unit}`]),
      outgoing:
        metric === "count"
          ? -f.sell_swaps
          : f[`outflow_${unit}`] == null
            ? null
            : -Number(f[`outflow_${unit}`]),
    }))
    .sort(
      (a, b) =>
        Math.abs(b.incoming || 0) +
          Math.abs(b.outgoing || 0) -
          (Math.abs(a.incoming || 0) + Math.abs(a.outgoing || 0)) ||
        a.chain.localeCompare(b.chain),
    );
  const visible = showAll ? rows : rows.slice(0, 8);
  const peak = Math.max(
    1,
    ...visible.flatMap((r) => [
      Math.abs(r.incoming || 0),
      Math.abs(r.outgoing || 0),
    ]),
  );
  const step = 10 ** Math.max(0, Math.floor(Math.log10(peak)) - 1);
  const extent = Math.ceil((peak * 1.08) / (2 * step)) * 2 * step;
  const format = (v: number) =>
    metric === "count"
      ? Math.abs(v).toLocaleString()
      : value(Math.abs(v), unit).replace(" ZEC", "");
  return (
    <section>
      <ChartCard
        title={group === "chains" ? "Flow by chain" : "Flow by token"}
        share={{ title: group === "chains" ? "ZEC cross-chain flow by chain" : "ZEC cross-chain flow by token", fileName: `zecblock-crosschain-flow-by-${group === "chains" ? "chain" : "token"}`, csv: () => objectRowsCsv(visible.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== "natives")))) }}
        height={180}
        controls={
          <PeriodPillTags
            aria-label="Chain flow metric"
            value={metric}
            onChange={setMetric}
            options={[
              { key: "volume", label: "Volume" },
              { key: "count", label: "Swaps" },
            ]}
          />
        }
      >
        <PeriodPillTags
          className="mb-4"
          aria-label="Flow grouping"
          value={group}
          onChange={(key) => {
            setGroup(key);
            setShowAll(false);
          }}
          options={[
            { key: "chains", label: "Chains" },
            { key: "tokens", label: "Tokens" },
          ]}
        />
        <p className="text-xs text-muted mb-5">
          Out of ZEC on the left. Into ZEC on the right. Hover for details.
        </p>
        {visible.length ? (
          <>
            <ResponsiveContainer
              width="100%"
              height={Math.max(210, visible.length * 48 + 45)}
              minWidth={0}
            >
              <BarChart
                data={visible}
                layout="vertical"
                stackOffset="sign"
                margin={{ left: 0, right: 12, top: 8, bottom: 8 }}
              >
                <CartesianGrid
                  stroke={colors.gridStroke}
                  horizontal={false}
                />
                <XAxis tickLine={false} axisLine={false}
                  type="number"
                  domain={[-extent, extent]}
                  ticks={[-extent, -extent / 2, 0, extent / 2, extent]}
                  tickFormatter={format}
                  tick={{ fill: colors.axis, fontSize: 12 }}
                />
                <YAxis
                  type="category"
                  dataKey="key"
                  width={group === "tokens" ? 170 : 122}
                  tickLine={false}
                  axisLine={false}
                  tick={({ x, y, payload }) => {
                    const row = rows.find((r) => r.key === payload.value)!;
                    return (
                      <foreignObject
                        x={Number(x) - (group === "tokens" ? 168 : 120)}
                        y={Number(y) - 16}
                        width={group === "tokens" ? 160 : 112}
                        height={32}
                      >
                        <SwapFilterLink
                          scrollToSwaps
                          className="flex h-full items-center justify-end gap-2 text-xs text-secondary hover:text-cipher-gold"
                          href={
                            href({
                              period,
                              chain: row.chain,
                              ...(group === "tokens"
                                ? { token: row.token }
                                : {}),
                              status: "SUCCESS",
                            }) + "#swaps"
                          }
                          aria-label={`View swaps for ${row.label}`}
                        >
                          <span className="flex min-w-0 flex-col items-end leading-tight">
                            <span className="truncate max-w-full">{row.label}</span>
                            {row.natives.length === 1 &&
                              row.natives[0].inflow_native != null &&
                              row.natives[0].outflow_native != null && (
                                <span
                                  className="text-caption font-mono tabular-nums text-muted truncate max-w-full"
                                  title={`${formatNative(Number(row.natives[0].outflow_native), row.natives[0].token)} out of ZEC · ${formatNative(Number(row.natives[0].inflow_native), row.natives[0].token)} into ZEC`}
                                >
                                  <span className="text-cipher-orange">
                                    {formatNative(Number(row.natives[0].outflow_native), row.natives[0].token, true)}
                                  </span>
                                  {" · "}
                                  <span className="text-cipher-green">
                                    {formatNative(Number(row.natives[0].inflow_native), row.natives[0].token, true)}
                                  </span>{" "}
                                  {nativeSymbol(row.natives[0].token)}
                                </span>
                              )}
                          </span>
                          <TokenChainIcon
                            token={row.token}
                            chain={row.chain}
                            size={20}
                          />
                        </SwapFilterLink>
                      </foreignObject>
                    );
                  }}
                />
                <ReferenceLine x={0} stroke={colors.axis} />
                <ChartTooltip
                  content={({ active, payload }) => {
                    const row = payload?.[0]?.payload as
                      (typeof rows)[number] | undefined;
                    return active && row ? (
                      <div style={getChartTooltipStyle(colors)}>
                        <p className="text-secondary mb-2">{row.label}</p>
                        <p className="text-cipher-orange">
                          Out of ZEC: {value(row[`outflow_${unit}`], unit)} ·{" "}
                          {row.sell_swaps.toLocaleString()} swaps
                        </p>
                        {nativeLine(row.natives, "outflow_native") && (
                          <p className="text-muted mb-1">
                            Received {nativeLine(row.natives, "outflow_native")}
                          </p>
                        )}
                        <p className="text-cipher-green">
                          Into ZEC: {value(row[`inflow_${unit}`], unit)} ·{" "}
                          {row.buy_swaps.toLocaleString()} swaps
                        </p>
                        {nativeLine(row.natives, "inflow_native") && (
                          <p className="text-muted">
                            Spent {nativeLine(row.natives, "inflow_native")}
                          </p>
                        )}
                      </div>
                    ) : null;
                  }}
                />
                <Bar
                  stackId="flow"
                  dataKey="outgoing"
                  name="Out of ZEC"
                  fill="var(--color-cipher-orange)"
                  maxBarSize={24}
                  radius={[4, 0, 0, 4]}
                />
                <Bar
                  stackId="flow"
                  dataKey="incoming"
                  name="Into ZEC"
                  fill="var(--color-cipher-green)"
                  maxBarSize={24}
                  radius={[0, 4, 4, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
            <div className="flex justify-center gap-5 text-xs mt-3">
              <span className="text-cipher-orange">■ Out of ZEC</span>
              <span className="text-cipher-green">■ Into ZEC</span>
            </div>
            {rows.length > 8 && (
              <button
                className="text-xs text-cipher-gold mt-5"
                onClick={() => setShowAll(!showAll)}
              >
                {showAll
                  ? `Show fewer ${group}`
                  : `Show ${rows.length - 8} more ${group} →`}
              </button>
            )}
          </>
        ) : (
          <p className="text-xs text-muted py-8">No flows in this period.</p>
        )}
      </ChartCard>
    </section>
  );
}
