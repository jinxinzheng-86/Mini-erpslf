import { randomUUID } from 'node:crypto'
import { query, queryOne, run, transaction } from '../db/connection'
import { allocateIssue, averageCostMicros, legacyQuantity, parseScaled, storedInteger } from '../lib/cost-math'
import type { IssueDraftInput, IssueReason, IssueResult } from '../../shared/issue'

type Balance = { qty: bigint; value: bigint }
type Header = { id: string; document_no: string; status: 'draft' | 'confirmed'; reason: IssueReason; business_date: number; remarks: string | null }
type Line = { id: string; item_id: string; quantity_scaled: number }
const reasons: IssueReason[] = ['sale', 'issue', 'other', 'adjustment', 'return']

function balance(itemId: string): Balance {
  const item = queryOne<{ archived_at: number | null }>('SELECT archived_at FROM items WHERE id = ?', [itemId])
  const stock = queryOne<{ current_stock: number }>('SELECT current_stock FROM item_stock WHERE item_id = ?', [itemId])
  const row = queryOne<{ quantity_scaled: number | null; value_minor: number | null; cost_status: string }>(
    'SELECT * FROM item_cost_balances WHERE item_id = ?', [itemId])
  if (!item || item.archived_at != null || !stock || !row) throw new Error('物料不存在、已停用或缺少余额')
  if (row.cost_status !== 'ready' || row.quantity_scaled == null || row.value_minor == null)
    throw new Error('成本待初始化，请先确认期初库存金额')
  const qty = legacyQuantity(stock.current_stock)
  const value = BigInt(row.value_minor)
  if (qty !== BigInt(row.quantity_scaled) || (qty === 0n && value !== 0n))
    throw new Error('数量账与成本账不一致')
  return { qty, value }
}

function header(id: string): Header {
  const row = queryOne<Header>('SELECT * FROM issue_documents WHERE id = ?', [id])
  if (!row) throw new Error('出库单不存在')
  return row
}
function result(row: Header): IssueResult {
  return { id: row.id, documentNo: row.document_no, status: row.status }
}

/** The ledger trigger invalidates the old cache; restore the new balance in the same transaction. */
function writeMovement(input: {
  itemId: string; qty: bigint; value: bigint; unit: bigint; direction: 'in' | 'out'
  reason: string; reference: string; date: number; remarks: string | null; reversalOf?: string
}, before: Balance): { id: string; after: Balance } {
  const sign = input.direction === 'in' ? 1n : -1n
  const after = { qty: before.qty + sign * input.qty, value: before.value + sign * input.value }
  if (after.qty < 0n) throw new Error('库存不足')
  if (after.value < 0n || (after.qty === 0n && after.value !== 0n)) throw new Error('冲销后成本余额异常，请核对')
  if (after.qty > 0n) storedInteger(averageCostMicros(after.value, after.qty))
  const id = randomUUID()
  const now = Date.now()
  run(`INSERT INTO stock_moves (id, moved_at, direction, item_id, qty, reason, reference_no, remarks, created_at,
    unit_cost_micros, amount_minor, cost_status, reversal_of_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'known', ?)`,
    [id, input.date, input.direction, input.itemId, storedInteger(input.qty) / 10000, input.reason,
      input.reference, input.remarks, now, storedInteger(input.unit), storedInteger(input.value), input.reversalOf ?? null])
  run("UPDATE item_cost_balances SET quantity_scaled = ?, value_minor = ?, cost_status = 'ready', updated_at = ? WHERE item_id = ?",
    [storedInteger(after.qty), storedInteger(after.value), now, input.itemId])
  const stock = queryOne<{ current_stock: number }>('SELECT current_stock FROM item_stock WHERE item_id = ?', [input.itemId])
  if (!stock || legacyQuantity(stock.current_stock) !== after.qty) throw new Error('出库后数量账与成本账不一致')
  return { id, after }
}

export const issueService = {
  createDraft(input: IssueDraftInput): IssueResult {
    const doc = input.documentNo.trim()
    if (!doc || doc.length > 100 || !Number.isSafeInteger(input.businessDate) || input.businessDate <= 0)
      throw new Error('出库单号或日期无效')
    if (!reasons.includes(input.reason) || !input.lines.length || input.lines.length > 1000)
      throw new Error('出库类型或明细无效')
    const seen = new Set<string>()
    const lines = input.lines.map(line => {
      if (seen.has(line.itemId)) throw new Error('出库单中物料不能重复')
      seen.add(line.itemId)
      const qty = parseScaled(line.quantity, 4)
      if (qty <= 0n) throw new Error('出库数量必须大于零')
      return { itemId: line.itemId, qty: storedInteger(qty) }
    })
    return transaction(() => {
      if (queryOne('SELECT id FROM issue_documents WHERE document_no = ?', [doc])) throw new Error('出库单号已存在')
      for (const line of lines) {
        const item = queryOne<{ archived_at: number | null }>('SELECT archived_at FROM items WHERE id = ?', [line.itemId])
        if (!item || item.archived_at != null) throw new Error('物料不存在或已停用')
      }
      const id = randomUUID()
      run("INSERT INTO issue_documents (id, document_no, business_date, reason, status, remarks, created_at) VALUES (?, ?, ?, ?, 'draft', ?, ?)",
        [id, doc, input.businessDate, input.reason, input.remarks?.trim() || null, Date.now()])
      for (const line of lines)
        run('INSERT INTO issue_document_lines (id, document_id, item_id, quantity_scaled) VALUES (?, ?, ?, ?)',
          [randomUUID(), id, line.itemId, line.qty])
      return { id, documentNo: doc, status: 'draft' }
    })
  },

  confirm(id: string): IssueResult {
    return transaction(() => {
      const doc = header(id)
      if (doc.status === 'confirmed') return result(doc)
      const lines = query<Line>('SELECT * FROM issue_document_lines WHERE document_id = ? ORDER BY id', [id])
      if (!lines.length) throw new Error('出库单没有明细')
      for (const line of lines) {
        const before = balance(line.item_id)
        const qty = BigInt(line.quantity_scaled)
        if (qty > before.qty) throw new Error('库存不足，无法确认出库')
        const value = allocateIssue(before.value, before.qty, qty)
        const unit = averageCostMicros(before.value, before.qty)
        const move = writeMovement({ itemId: line.item_id, qty, value, unit, direction: 'out', reason: doc.reason,
          reference: doc.document_no, date: doc.business_date, remarks: doc.remarks }, before)
        run(`UPDATE issue_document_lines SET move_id = ?, amount_minor = ?, unit_cost_micros = ?,
          before_quantity_scaled = ?, before_value_minor = ?, after_quantity_scaled = ?, after_value_minor = ?,
          after_average_micros = ? WHERE id = ?`,
          [move.id, storedInteger(value), storedInteger(unit), storedInteger(before.qty), storedInteger(before.value),
            storedInteger(move.after.qty), storedInteger(move.after.value),
            move.after.qty === 0n ? null : storedInteger(averageCostMicros(move.after.value, move.after.qty)), line.id])
      }
      run("UPDATE issue_documents SET status = 'confirmed', confirmed_at = ? WHERE id = ? AND status = 'draft'", [Date.now(), id])
      return result(header(id))
    })
  },

  reverse(moveId: string, reason: string): { id: string } {
    const note = reason.trim()
    if (!note || note.length > 500) throw new Error('请填写不超过 500 字的冲销原因')
    return transaction(() => {
      const existing = queryOne<{ reversal_move_id: string }>('SELECT reversal_move_id FROM inventory_reversals WHERE original_move_id = ?', [moveId])
      if (existing) return { id: existing.reversal_move_id }
      const original = queryOne<{ item_id: string; qty: number; direction: 'in' | 'out'; unit_cost_micros: number | null;
        amount_minor: number | null; cost_status: string; voided_at: number | null; reversal_of_id: string | null }>(
        'SELECT * FROM stock_moves WHERE id = ?', [moveId])
      const linked = queryOne(`SELECT move_id FROM purchase_receipt_lines WHERE move_id = ?
        UNION ALL SELECT move_id FROM issue_document_lines WHERE move_id = ?`, [moveId, moveId])
      if (!original || !linked || original.cost_status !== 'known' || original.voided_at != null ||
          original.reversal_of_id != null || original.unit_cost_micros == null || original.amount_minor == null)
        throw new Error('仅支持冲销已确认且成本已知的采购或普通出库')
      const before = balance(original.item_id)
      const qty = legacyQuantity(original.qty)
      const value = BigInt(original.amount_minor)
      const movement = writeMovement({ itemId: original.item_id, qty, value, unit: BigInt(original.unit_cost_micros),
        direction: original.direction === 'in' ? 'out' : 'in', reason: 'return', reference: moveId,
        date: Date.now(), remarks: note, reversalOf: moveId }, before)
      run(`INSERT INTO inventory_reversals (id, original_move_id, reversal_move_id, reason, confirmed_at,
        before_quantity_scaled, before_value_minor, after_quantity_scaled, after_value_minor) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [randomUUID(), moveId, movement.id, note, Date.now(), storedInteger(before.qty), storedInteger(before.value),
          storedInteger(movement.after.qty), storedInteger(movement.after.value)])
      return { id: movement.id }
    })
  }
}
