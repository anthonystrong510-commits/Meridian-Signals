import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { MarketInstrument } from '../types/trading';
import { formatPrice } from '../lib/formatters';

interface PriceChartProps {
  instrument: MarketInstrument;
  showTargets?: boolean;
  height?: number;
}

export function PriceChart({ instrument, showTargets = true, height = 270 }: PriceChartProps) {
  const isBuy = instrument.action === 'BUY';
  const isSell = instrument.action === 'SELL';
  const strokeColor = isBuy ? '#10B981' : isSell ? '#F43F5E' : '#0EA5E9';
  const gradientId = `priceGrad-${instrument.symbol.replace(/[^a-zA-Z0-9]/g, '')}`;

  const data = instrument.candles.map((c) => ({
    time: c.time,
    close: c.close,
    high: c.high,
    low: c.low,
  }));

  const vals = [
    ...data.map((d) => d.low),
    ...data.map((d) => d.high),
    ...(showTargets ? [instrument.stopLoss, instrument.tp1] : []),
  ];
  const minVal = Math.min(...vals);
  const maxVal = Math.max(...vals);
  const pad = Math.max((maxVal - minVal) * 0.14, instrument.pipSize * 2);

  return (
    <div style={{ height }} className="w-full min-w-0">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor={strokeColor} stopOpacity={0.28} />
              <stop offset="95%" stopColor={strokeColor} stopOpacity={0.01} />
            </linearGradient>
          </defs>
          <CartesianGrid
            strokeDasharray="3 3"
            vertical={false}
            stroke="currentColor"
            className="text-slate-200 dark:text-slate-800/80"
          />
          <XAxis
            dataKey="time"
            tick={{ fontSize: 11, fill: '#64748B', fontFamily: 'JetBrains Mono' }}
            axisLine={false}
            tickLine={false}
            minTickGap={28}
          />
          <YAxis
            domain={[minVal - pad, maxVal + pad]}
            orientation="right"
            tick={{ fontSize: 11, fill: '#64748B', fontFamily: 'JetBrains Mono' }}
            tickFormatter={(v) => formatPrice(Number(v), instrument.decimals)}
            axisLine={false}
            tickLine={false}
            width={72}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: '#0F172A',
              borderColor: '#334155',
              borderRadius: '10px',
              fontSize: '12px',
              fontFamily: 'JetBrains Mono',
              color: '#F8FAFC',
            }}
            formatter={(value: unknown) => [
              formatPrice(Number(value), instrument.decimals),
              instrument.symbol,
            ]}
          />
          {showTargets && (
            <>
              <ReferenceLine
                y={instrument.tp1}
                stroke="#10B981"
                strokeDasharray="4 4"
                strokeOpacity={0.7}
                label={{
                  value: 'TP1',
                  position: 'insideTopLeft',
                  fill: '#10B981',
                  fontSize: 10,
                  fontFamily: 'JetBrains Mono',
                }}
              />
              <ReferenceLine
                y={instrument.stopLoss}
                stroke="#F43F5E"
                strokeDasharray="4 4"
                strokeOpacity={0.7}
                label={{
                  value: 'SL',
                  position: 'insideBottomLeft',
                  fill: '#F43F5E',
                  fontSize: 10,
                  fontFamily: 'JetBrains Mono',
                }}
              />
            </>
          )}
          <Area
            type="monotone"
            dataKey="close"
            stroke={strokeColor}
            strokeWidth={2}
            fill={`url(#${gradientId})`}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
