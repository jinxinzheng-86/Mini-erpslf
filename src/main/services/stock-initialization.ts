import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { itemsRepo } from '../db/items'
import { inventoryCostRepo } from '../db/inventory-cost'
import { query, queryOne, run, transaction } from '../db/connection'
import { divideHalfUp, legacyQuantity, storedInteger } from '../lib/cost-math'
import { createBackup } from './backup'
import { readInitializationWorkbook } from './stock-initialization-xlsx'
import type { ItemType } from '../../shared/types'
import type {
  InitializationEdit, InitializationPreview, InitializationResult, InitializationReview, InitializationRow
} from '../../shared/stock-initialization'

const types = new Set<ItemType>(['RM', 'WIP', 'FG', 'BOUGHT_OUT', 'CONSUMABLE', 'ASSET'])
const hash = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex')

// Parse decimal source values without using floating point for cost calculations.
function scaled(text: string, places: number, round: boolean): bigint {
  const match = /^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text.trim())
  if (!match) throw new Error('数值格式无效')
  const fraction = match[2] ?? '', exponent = Number(match[3] ?? 0)
  if (Math.abs(exponent) > 30 || match[1]!.length + fraction.length > 40) throw new Error('数值超出范围')
  const digits = BigInt(match[1]! + fraction)
  const power = places + exponent - fraction.length
  if (power >= 0) return digits * 10n ** BigInt(power)
  const divisor = 10n ** BigInt(-power)
  if (!round && digits % divisor !== 0n) throw new Error('小数精度超出限制')
  return round ? divideHalfUp(digits, divisor) : digits / divisor
}
function signedQuantity(text: string): bigint {
  const t = text.trim()
  if (!t) return 0n
  return t.startsWith('-') ? -scaled(t.slice(1), 4, false) : scaled(t.startsWith('+') ? t.slice(1) : t, 4, false)
}
function quantityText(q: bigint): string {
  return (q / 10000n).toString() + '.' + (q % 10000n).toString().padStart(4, '0')
}
function moneyText(c: bigint): string {
  return (c / 100n).toString() + '.' + (c % 100n).toString().padStart(2, '0')
}
type Prepared = { row: InitializationRow; edit: InitializationEdit; original: bigint; adjustment: bigint; final: bigint; value: bigint | null; basis: string }

function prepare(rows: InitializationRow[], edits: InitializationEdit[], source: string): {
  review: InitializationReview; lines: Prepared[]
} {
  const errors: string[] = [], warnings: string[] = [], lines: Prepared[] = []
  const map = new Map<string, InitializationEdit>()
  for (const edit of edits) {
    if (map.has(edit.code)) errors.push('调整记录重复：' + edit.code)
    map.set(edit.code, edit)
  }
  if (map.size !== rows.length) errors.push('调整记录数量不一致')
  let quantity = 0n, amount = 0n, pending = 0
  for (const row of rows) {
    try {
      const provided = map.get(row.code)
      if (!provided || (provided.type != null && !types.has(provided.type))) throw new Error('物料类型无效')
      const edit = { ...provided, unit: provided.unit.trim() || '个' }
      if (edit.unit.length > 50) throw new Error('单位过长')
      if (row.count == null) throw new Error('原盘点数量为空，请先核实工作簿')
      const original = scaled(row.count, 4, false), adjustment = signedQuantity(edit.adjustment)
      const final = original + adjustment
      storedInteger(original); storedInteger(final)
      let value: bigint | null = null
      let basis = source + '；原行 ' + row.sourceRow
      if (edit.amountOverride != null && edit.amountOverride.trim() !== '') {
        if (!edit.basis.trim() || edit.basis.length > 800) throw new Error('调整金额须填写成本依据')
        value = scaled(edit.amountOverride, 2, false)
        basis += '；人工确认：' + edit.basis.trim()
        if (final > 0n && value === 0n) throw new Error('有库存时零金额需另行核实，不能作为已知成本')
      } else if (final === 0n) {
        value = 0n
      } else {
        let unit: bigint | null = null
        try { if (row.unitCost != null) unit = scaled(row.unitCost, 6, true) } catch { /* unknown source cost */ }
        if (adjustment === 0n && row.candidateAmount != null) {
          try {
            const candidate = scaled(row.candidateAmount, 2, false)
            if (candidate > 0n || (unit != null && unit > 0n && candidate === 0n)) value = candidate
          } catch { /* fall back to source unit cost */ }
        }
        if (value == null && unit != null && unit > 0n)
          value = divideHalfUp(final * unit, 100_000_000n)
      }
      if (value != null) storedInteger(value)
      if (value == null) { pending++; warnings.push(row.code + '：成本待初始化') }
      quantity += final
      amount += value ?? 0n
      lines.push({ row, edit, original, adjustment, final, value, basis })
    } catch (err) { errors.push(row.code + '：' + (err instanceof Error ? err.message : String(err))) }
  }
  try { storedInteger(quantity); storedInteger(amount) } catch { errors.push('汇总数量或金额超出支持范围') }
  return { review: { count: rows.length, quantityScaled: quantity.toString(), amountMinor: amount.toString(),
    pendingCount: pending, errors, warnings, lines: lines.map(l => ({
      code: l.row.code, finalQuantity: quantityText(l.final), amount: l.value == null ? null : moneyText(l.value)
    })) }, lines }
}

/** A batch is permitted only before any inventory or document activity. */
function existingProblems(rows: InitializationRow[]): string[] {
  const problems: string[] = []
  const tables = ['stock_initialization_batches', 'stock_moves', 'purchase_receipts', 'issue_documents',
    'cost_initializations', 'orders', 'bom_lines']
  for (const table of tables) {
    if ((queryOne<{ n: number }>('SELECT COUNT(*) n FROM ' + table)?.n ?? 0) > 0)
      problems.push('数据库已有业务记录：' + table)
  }
  if (queryOne('SELECT id FROM items WHERE opening_stock != 0 LIMIT 1')) problems.push('数据库已有期初库存')
  const existing = itemsRepo.mapByCodes(rows.map(r => r.code))
  for (const row of rows) if (existing.has(row.code.toLowerCase())) problems.push('编码已存在：' + row.code)
  return problems
}

let session: { token: string; file: string; sha: string; rows: InitializationRow[] } | null = null
function current(token: string): NonNullable<typeof session> {
  if (!session || session.token !== token) throw new Error('预览已失效，请重新选择工作簿')
  return session
}

export const stockInitializationService = {
  report(batchId: string): string {
    const batch = queryOne<{ source_name: string; count_date: string }>(
      'SELECT source_name, count_date FROM stock_initialization_batches WHERE id = ?', [batchId])
    if (!batch) throw new Error('初始化批次不存在')
    const rows = query<{ code: string; name: string; source_row: number; counted_scaled: number;
      adjustment_scaled: number; final_scaled: number; value_minor: number | null; basis: string }>(
      `SELECT l.item_code AS code, l.item_name AS name, l.source_row, l.counted_scaled, l.adjustment_scaled, l.final_scaled,
        l.value_minor, l.basis FROM stock_initialization_lines l
        WHERE l.batch_id = ? ORDER BY l.source_row`, [batchId])
    const quote = (v: unknown): string => '"' + String(v ?? '').replace(/"/g, '""') + '"'
    const data: unknown[][] = [['批次', '来源文件', '盘点日期', '编码', '名称', '来源行', '原盘点数量',
      '调整数量', '最终数量', '期初金额', '成本状态', '依据']]
    for (const r of rows) data.push([batchId, batch.source_name, batch.count_date, r.code, r.name, r.source_row,
      r.counted_scaled / 10000, r.adjustment_scaled / 10000, r.final_scaled / 10000,
      r.value_minor == null ? '' : moneyText(BigInt(r.value_minor)), r.value_minor == null ? '待初始化' : '已初始化', r.basis])
    return '\uFEFF' + data.map(row => row.map(quote).join(',')).join('\r\n')
  },
  preview(file: string): InitializationPreview {
    const sha = hash(file)
    const rows = readInitializationWorkbook(file)
    const token = randomUUID()
    session = { token, file, sha, rows }
    return { token, fileName: basename(file), rows, problems: existingProblems(rows) }
  },
  review(token: string, edits: InitializationEdit[]): InitializationReview {
    const s = current(token)
    const { review } = prepare(s.rows, edits, basename(s.file) + ' SHA256 ' + s.sha)
    review.errors.push(...existingProblems(s.rows))
    return review
  },
  execute(token: string, edits: InitializationEdit[], allowPending: boolean, userDataPath: string): InitializationResult {
    const s = current(token)
    if (hash(s.file) !== s.sha) throw new Error('工作簿已变化，请重新预览')
    const { review, lines } = prepare(s.rows, edits, basename(s.file) + ' SHA256 ' + s.sha)
    const check = (): void => {
      const issues = [...review.errors, ...existingProblems(s.rows)]
      if (issues.length) throw new Error(issues.slice(0, 10).join('；'))
      if (review.pendingCount && !allowPending) throw new Error('存在未知成本，请确认保留为待初始化')
    }
    check()
    const backup = createBackup(userDataPath, 'before-initialization', false)
    if (!backup) throw new Error('自动备份失败，未执行初始化')
    const batchId = randomUUID()
    transaction(() => {
      check()
      run('INSERT INTO stock_initialization_batches (id, source_name, source_sha256, count_date, confirmed_at, item_count, quantity_scaled, value_minor, pending_count) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [batchId, basename(s.file), s.sha, '2026-01-04', Date.now(), lines.length, Number(review.quantityScaled),
          Number(review.amountMinor), review.pendingCount])
      for (const line of lines) {
        const { row, edit, original, adjustment, final, value, basis } = line
        const notes = [row.specification && '规格型号：' + row.specification,
          row.category && '原商品类别：' + row.category, row.notes].filter(Boolean).join('\n')
        const created = itemsRepo.create({ code: row.code, name: row.name, unit: edit.unit,
          type: edit.type ?? 'RM', categoryPending: edit.type == null, sourceCategory: row.category,
          specification: row.specification, unitPending: !row.unit && edit.unit === '个',
          openingStock: Number(final) / 10000, notes })
        if (created.duplicate) throw new Error('物料编码已存在：' + row.code)
        const id = created.item.id
        if (final > 0n && value != null)
          inventoryCostRepo.initialize({ itemId: id, quantity: quantityText(final), value: moneyText(value), basis })
        run('INSERT INTO stock_initialization_lines VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [batchId, id, row.code, row.name, row.sourceRow, row.category, row.specification, Number(original), Number(adjustment),
            Number(final), value == null ? null : Number(value), basis])
        const actual = queryOne<{ current_stock: number; quantity_scaled: number | null; value_minor: number | null }>(
          'SELECT st.current_stock, b.quantity_scaled, b.value_minor FROM item_stock st JOIN item_cost_balances b ON b.item_id = st.item_id WHERE st.item_id = ?', [id])
        if (!actual || legacyQuantity(actual.current_stock) !== final ||
            (value != null && (actual.quantity_scaled !== Number(final) || actual.value_minor !== Number(value))) ||
            (value == null && actual.value_minor != null)) throw new Error('初始化余额核对失败：' + row.code)
      }
      const count = queryOne<{ n: number }>('SELECT COUNT(*) n FROM stock_initialization_lines WHERE batch_id = ?', [batchId])?.n
      if (count !== lines.length) throw new Error('初始化行数核对失败')
    })
    session = null
    return { ...review, batchId, backupPath: backup.path }
  }
}
