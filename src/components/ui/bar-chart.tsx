'use client'

import {
  Bar,
  BarChart as RechartsBarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { cn } from '@/lib/utils'

export type BarChartColor =
  | 'teal'
  | 'violet'
  | 'blue'
  | 'emerald'
  | 'amber'
  | 'cyan'
  | 'pink'
  | 'lime'
  | 'fuchsia'
  | 'gray'

const COLOR_HEX: Record<BarChartColor, string> = {
  teal: '#0d9488',
  violet: '#7c3aed',
  blue: '#2563eb',
  emerald: '#059669',
  amber: '#d97706',
  cyan: '#0891b2',
  pink: '#db2777',
  lime: '#65a30d',
  fuchsia: '#c026d3',
  gray: '#6b7280',
}

const DEFAULT_COLORS: BarChartColor[] = ['teal', 'violet']

interface TooltipPayloadItem {
  name?: string | number
  value?: number | string | Array<number | string>
  color?: string
  dataKey?: string | number
}

function ChartTooltip({
  active,
  payload,
  label,
  valueFormatter,
}: {
  active?: boolean
  payload?: readonly TooltipPayloadItem[]
  label?: string | number
  valueFormatter: (value: number) => string
}) {
  if (!active || !payload || payload.length === 0) return null

  return (
    <div className="rounded-md border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md">
      {label != null && (
        <div className="mb-1.5 font-medium text-foreground">{String(label)}</div>
      )}
      <div className="space-y-1">
        {payload.map((entry, idx) => {
          const rawValue = Array.isArray(entry.value) ? entry.value[0] : entry.value
          const numericValue = typeof rawValue === 'number' ? rawValue : Number(rawValue ?? 0)
          const key = String(entry.dataKey ?? entry.name ?? idx)
          return (
            <div key={key} className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <span
                  className="h-2 w-2 shrink-0 rounded-xs"
                  style={{ backgroundColor: entry.color ?? COLOR_HEX.teal }}
                  aria-hidden="true"
                />
                <span>{String(entry.name ?? key)}</span>
              </span>
              <span className="font-medium tabular-nums text-foreground">
                {valueFormatter(Number.isFinite(numericValue) ? numericValue : 0)}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export interface BarChartProps {
  data: Record<string, unknown>[]
  index: string
  categories: string[]
  colors?: BarChartColor[]
  type?: 'default' | 'stacked'
  yAxisWidth?: number
  showLegend?: boolean
  legendPosition?: 'left' | 'center' | 'right'
  valueFormatter?: (value: number) => string
  className?: string
}

const defaultFormatter = (value: number) => String(value)

export function BarChart({
  data,
  index,
  categories,
  colors = DEFAULT_COLORS,
  type = 'default',
  yAxisWidth = 48,
  showLegend = true,
  legendPosition = 'right',
  valueFormatter = defaultFormatter,
  className,
}: BarChartProps) {
  const isStacked = type === 'stacked'
  const palette = colors.length > 0 ? colors : DEFAULT_COLORS
  const legendJustify =
    legendPosition === 'left'
      ? 'justify-start'
      : legendPosition === 'center'
        ? 'justify-center'
        : 'justify-end'

  return (
    <div className={cn('flex w-full flex-col', className)}>
      {showLegend && categories.length > 0 && (
        <div className={cn('mb-2 flex flex-wrap items-center gap-3 text-xs text-muted-foreground', legendJustify)}>
          {categories.map((category, idx) => {
            const colorName = palette[idx % palette.length] ?? 'teal'
            const hex = COLOR_HEX[colorName] ?? COLOR_HEX.teal
            return (
              <div key={category} className="flex items-center gap-1.5">
                <span
                  className="h-2 w-2 shrink-0 rounded-xs"
                  style={{ backgroundColor: hex }}
                  aria-hidden="true"
                />
                <span>{category}</span>
              </div>
            )
          })}
        </div>
      )}
      <div className="min-h-[160px] w-full flex-1">
        <ResponsiveContainer width="100%" height="100%">
          <RechartsBarChart data={data} margin={{ top: 6, right: 6, bottom: 0, left: 0 }}>
            <CartesianGrid
              vertical={false}
              strokeDasharray="3 3"
              stroke="var(--border)"
              strokeOpacity={0.6}
            />
            <XAxis
              dataKey={index}
              tickLine={false}
              axisLine={false}
              tick={{ fill: 'var(--muted-foreground)', fontSize: 12 }}
              tickMargin={6}
              minTickGap={16}
            />
            <YAxis
              width={yAxisWidth}
              tickLine={false}
              axisLine={false}
              tick={{ fill: 'var(--muted-foreground)', fontSize: 12 }}
              tickFormatter={(val: unknown) => {
                const n = typeof val === 'number' ? val : Number(val ?? 0)
                return valueFormatter(Number.isFinite(n) ? n : 0)
              }}
            />
            <Tooltip
              cursor={{ fill: 'var(--muted)', opacity: 0.35 }}
              content={(props) => (
                <ChartTooltip
                  active={props.active}
                  payload={props.payload as readonly TooltipPayloadItem[] | undefined}
                  label={props.label}
                  valueFormatter={valueFormatter}
                />
              )}
            />
            {categories.map((category, idx) => {
              const colorName = palette[idx % palette.length] ?? 'teal'
              const hex = COLOR_HEX[colorName] ?? COLOR_HEX.teal
              const isTopOfStack = !isStacked || idx === categories.length - 1
              return (
                <Bar
                  key={category}
                  dataKey={category}
                  name={category}
                  fill={hex}
                  stackId={isStacked ? 'stack' : undefined}
                  radius={isTopOfStack ? [4, 4, 0, 0] : [0, 0, 0, 0]}
                  isAnimationActive={false}
                />
              )
            })}
          </RechartsBarChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}
