import { queryOne, run, transaction, query } from '../db/connection'
import { randomUUID } from 'node:crypto'
import { averageCostMicros, divideHalfUp, legacyQuantity, parseScaled, storedInteger } from '../lib/cost-math'
import type { PurchaseDraftInput, PurchaseResult } from '../../shared/purchase'

type ReceiptRow = { id: string; document_no: string; status: 'draft' | 'confirmed' }
type LineRow = { id: string; item_id: string; quantity_scaled: number; unit_cost_micros: number; amount_minor: number }
type BalanceRow = { quantity_scaled: number | null; value_minor: number | null; cost_status: 'pending' | 'ready' }

function receipt(id: string): ReceiptRow {
  const row = queryOne<ReceiptRow>('SELECT id, document_no, status FROM purchase_receipts WHERE id = ?', [id])
  if (!row) throw new Error('采购单不存在')
  return row
}

function result(row: ReceiptRow): PurchaseResult {
  return { id: row.id, documentNo: row.document_no, status: row.status }
}

export const purchaseService = {
  createDraft(input: PurchaseDraftInput): PurchaseResult {
    const documentNo = input.documentNo.trim()
    if (!documentNo || documentNo.length > 100) throw new Error('采购单号不能为空且不能超过 100 字符')
    if (!Number.isSafeInteger(input.businessDate) || input.businessDate <= 0) throw new Error('业务日期无效')
    if (!input.lines.length || input.lines.length > 1000) throw new Error('采购明细数量无效')
    const seen = new Set<string>()
    const lines = input.lines.map(line => {
      if (seen.has(line.itemId)) throw new Error('采购单中物料不能重复')
      seen.add(line.itemId)
      const qty = parseScaled(line.quantity, 4)
      const price = parseScaled(line.unitCost, 6)
      if (qty <= 0n) throw new Error('采购数量必须大于零')
      const amount = divideHalfUp(qty * price, 100_000_000n)
      return { itemId: line.itemId, qty: storedInteger(qty), price: storedInteger(price), amount: storedInteger(amount) }
    })
    return transaction(() => {
      if (queryOne('SELECT id FROM purchase_receipts WHERE document_no = ?', [documentNo]))
        throw new Error('采购单号已存在')
      for (const line of lines) {
        const item = queryOne<{ archived_at: number | null }>('SELECT archived_at FROM items WHERE id = ?', [line.itemId])
        if (!item || item.archived_at != null) throw new Error('物料不存在或已停用')
      }
      const id = randomUUID()
      run("INSERT INTO purchase_receipts (id, document_no, business_date, status, remarks, created_at) VALUES (?, ?, ?, 'draft', ?, ?)",
        [id, documentNo, input.businessDate, input.remarks?.trim() || null, Date.now()])
      for (const line of lines)
        run('INSERT INTO purchase_receipt_lines (id, receipt_id, item_id, quantity_scaled, unit_cost_micros, amount_minor) VALUES (?, ?, ?, ?, ?, ?)',
          [randomUUID(), id, line.itemId, line.qty, line.price, line.amount])
      return { id, documentNo, status: 'draft' }
    })
  },

  confirm(id: string): PurchaseResult {
    return transaction(() => {
      const header = receipt(id)
      if (header.status === 'confirmed') return result(header)
      const lines = query<LineRow>('SELECT * FROM purchase_receipt_lines WHERE receipt_id = ? ORDER BY id', [id])
      if (!lines.length) throw new Error('采购单没有明细')
      const date = queryOne<{ business_date: number; remarks: string | null }>(
        'SELECT business_date, remarks FROM purchase_receipts WHERE id = ?', [id])!
      const now = Date.now()
      for (const line of lines) {
        const item = queryOne<{ code: string; archived_at: number | null }>('SELECT code, archived_at FROM items WHERE id = ?', [line.item_id])
        if (!item || item.archived_at != null) throw new Error('物料不存在或已停用')
        const stock = queryOne<{ current_stock: number }>('SELECT current_stock FROM item_stock WHERE item_id = ?', [line.item_id])
        const balance = queryOne<BalanceRow>('SELECT * FROM item_cost_balances WHERE item_id = ?', [line.item_id])
        if (!stock || !balance) throw new Error('缺少库存成本余额')
        const beforeQty = legacyQuantity(stock.current_stock)
        if (beforeQty > 0n && balance.cost_status !== 'ready')
          throw new Error(item.code + ' 成本待初始化，请先确认期初库存金额')
        if (balance.cost_status === 'ready' && (balance.quantity_scaled === null ||
            BigInt(balance.quantity_scaled) !== beforeQty || balance.value_minor === null))
          throw new Error(item.code + ' 数量账与成本账不一致')
        const beforeValue = balance.cost_status === 'ready' ? BigInt(balance.value_minor!) : 0n
        if (beforeQty === 0n && beforeValue !== 0n) throw new Error('零库存存在金额余额，请先核对')
        const afterQty = beforeQty + BigInt(line.quantity_scaled)
        const afterValue = beforeValue + BigInt(line.amount_minor)
        const avg = averageCostMicros(afterValue, afterQty)
        const qtyStored = storedInteger(afterQty)
        const valueStored = storedInteger(afterValue)
        const avgStored = storedInteger(avg)
        const moveId = randomUUID()
        // Inserting the legacy ledger row invalidates the balance via the v4 trigger.
        // Restore the newly calculated balance inside this same transaction.
        run(`INSERT INTO stock_moves (id, moved_at, direction, item_id, qty, reason, reference_no, remarks, created_at,
            unit_cost_micros, amount_minor, cost_status)
          VALUES (?, ?, 'in', ?, ?, 'purchase', ?, ?, ?, ?, ?, 'known')`,
          [moveId, date.business_date, line.item_id, line.quantity_scaled / 10000, header.document_no,
            date.remarks, now, line.unit_cost_micros, line.amount_minor])
        run("UPDATE item_cost_balances SET quantity_scaled = ?, value_minor = ?, cost_status = 'ready', updated_at = ? WHERE item_id = ?",
          [qtyStored, valueStored, now, line.item_id])
        run(`UPDATE purchase_receipt_lines SET move_id = ?, before_quantity_scaled = ?, before_value_minor = ?,
          after_quantity_scaled = ?, after_value_minor = ?, after_average_micros = ? WHERE id = ?`,
          [moveId, storedInteger(beforeQty), storedInteger(beforeValue), qtyStored, valueStored, avgStored, line.id])
        const actual = queryOne<{ current_stock: number }>('SELECT current_stock FROM item_stock WHERE item_id = ?', [line.item_id])
        if (!actual || legacyQuantity(actual.current_stock) !== afterQty) throw new Error('入库后数量账与成本账不一致')
      }
      run("UPDATE purchase_receipts SET status = 'confirmed', confirmed_at = ? WHERE id = ? AND status = 'draft'", [now, id])
      return result(receipt(id))
    })
  }
}
