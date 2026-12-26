import { format, formatDistanceToNowStrict, isThisYear, isToday, isTomorrow, isYesterday } from 'date-fns'
import { zhCN } from 'date-fns/locale'

/**
 * Quantities print without trailing zeros: a count of screws should read "12", not
 * "12.0000", but 2.5 kg has to stay 2.5. Fixed decimals on a stock report make every
 * number harder to scan.
 */
export function formatQty(value: number | null | undefined, unit?: string): string {
  if (value == null) return '—'
  const rounded = Math.round(value * 10_000) / 10_000
  const text = Number.isInteger(rounded) ? rounded.toLocaleString() : rounded.toLocaleString(undefined, { maximumFractionDigits: 4 })
  return unit ? `${text} ${unit}` : text
}

/** 分 → ¥金额文本，避免金额经过 JS 浮点。 */
export function formatMoneyMinor(minor: number | null | undefined, unknown = '—'): string {
  if (minor == null) return unknown
  const value = BigInt(minor)
  const negative = value < 0n
  const abs = negative ? -value : value
  return `${negative ? '-' : ''}¥${(abs / 100n).toLocaleString('zh-CN')}.${(abs % 100n).toString().padStart(2, '0')}`
}

/** 单位成本（百万分之一元）→ 保留六位小数的展示文本。 */
export function formatUnitCostMicros(micros: number | null | undefined, unknown = '—'): string {
  if (micros == null) return unknown
  const value = BigInt(micros)
  return `¥${(value / 1_000_000n).toLocaleString('zh-CN')}.${(value % 1_000_000n).toString().padStart(6, '0')}`
}

export function formatScaledQty(scaled: number | null | undefined, unit?: string): string {
  if (scaled == null) return '—'
  return formatQty(scaled / 10_000, unit)
}

export const DOCUMENT_STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  confirmed: '已确认'
}

/** 单据类型的中文名称；采购为采购入库，出库按业务原因区分。 */
export function documentTypeLabel(doc: { kind: string; reason?: string | null }): string {
  if (doc.kind === 'purchase') return '采购入库'
  return ({
    sale: '销售出库',
    other: '其他出库',
    issue: '订单领料',
    adjustment: '其他出库',
    return: '其他出库'
  } as Record<string, string>)[doc.reason ?? ''] ?? '普通出库'
}

export function formatWeight(kg: number | null | undefined): string {
  if (kg == null) return '—'
  if (kg === 0) return '0 kg'
  // Grams below a kilo, tonnes above a thousand: nobody reads "0.045 kg".
  if (Math.abs(kg) < 1) return `${Math.round(kg * 1000).toLocaleString()} g`
  if (Math.abs(kg) >= 1000) return `${(kg / 1000).toLocaleString(undefined, { maximumFractionDigits: 2 })} t`
  return `${kg.toLocaleString(undefined, { maximumFractionDigits: 3 })} kg`
}

export function formatDate(ts: number | null | undefined): string {
  if (!ts) return '—'
  const date = new Date(ts)
  if (isToday(date)) return '今天'
  if (isTomorrow(date)) return '明天'
  if (isYesterday(date)) return '昨天'
  return format(date, isThisYear(date) ? 'M月d日' : 'yyyy年M月d日', { locale: zhCN })
}

export function formatDateTime(ts: number | null | undefined): string {
  if (!ts) return '—'
  const date = new Date(ts)
  if (isToday(date)) return `今天 ${format(date, 'HH:mm')}`
  if (isYesterday(date)) return `昨天 ${format(date, 'HH:mm')}`
  return format(date, isThisYear(date) ? 'M月d日 HH:mm' : 'yyyy年M月d日 HH:mm', { locale: zhCN })
}

/** For a date input, which needs yyyy-MM-dd in local time. */
export function toDateInput(ts: number | null | undefined): string {
  if (!ts) return ''
  return format(new Date(ts), 'yyyy-MM-dd')
}

/** Parses a date input back to a timestamp at local midnight. */
export function fromDateInput(value: string): number | null {
  if (!value) return null
  const [y, m, d] = value.split('-').map(Number)
  if (!y || !m || !d) return null
  return new Date(y, m - 1, d).getTime()
}

export function formatRelative(ts: number | null | undefined): string {
  if (!ts) return '从未'
  const diff = Date.now() - ts
  if (Math.abs(diff) < 60_000) return '刚刚'
  return formatDistanceToNowStrict(new Date(ts), { locale: zhCN, addSuffix: true })
}

/** "Due in 3 days" / "4 days overdue" — the phrasing an order list needs. */
export function formatDue(ts: number | null | undefined): { label: string; tone: 'overdue' | 'soon' | 'later' | 'none' } {
  if (!ts) return { label: "未设交期", tone: 'none' }
  const diff = ts - Date.now()
  if (diff < 0) return { label: `已逾期 ${formatDistanceToNowStrict(new Date(ts), { locale: zhCN })}`, tone: 'overdue' }
  if (diff < 3 * 86_400_000) return { label: `剩余 ${formatDistanceToNowStrict(new Date(ts), { locale: zhCN })}`, tone: 'soon' }
  return { label: `交期 ${formatDate(ts)}`, tone: 'later' }
}

export function pluralise(count: number, singular: string, _plural?: string): string {
  const units: Record<string, string> = { item: '项物料', entry: '条记录', order: '张订单', component: '个组件', line: '行', location: '个库位', day: '天', part: '种物料', product: '种产品', field: '项', supplier: '家供应商' }
  return `${count} ${units[singular] ?? singular}`
}

export const ORDER_STATUS_LABELS: Record<string, string> = {
  draft: "草稿",
  planned: "已计划",
  in_production: "生产中",
  completed: "已完成",
  cancelled: "已取消"
}

export const MOVE_REASON_LABELS: Record<string, string> = {
  purchase: "采购入库",
  issue: "订单领料",
  production: "生产入库",
  sale: "销售出库",
  return: "退回",
  adjustment: "盘点调整",
  opening: "期初余额",
  other: "其他"
}
