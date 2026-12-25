import { randomUUID } from 'node:crypto'
import { query, queryOne, run, transaction } from './connection'
import { averageCostMicros, legacyQuantity, parseScaled, storedInteger } from '../lib/cost-math'

type BalanceRow = { item_id: string; quantity_scaled: number | null; value_minor: number | null; cost_status: 'pending' | 'ready' }
export type CostClassification = 'ready' | 'pending' | 'negative' | 'unsupported'
export interface CostClassificationRow {
  itemId: string
  code: string
  currentStock: number
  status: CostClassification
}

export const inventoryCostRepo = {
  summary(itemId: string): { status: CostClassification; valueMinor: number | null; averageCostMicros: number | null } | null {
    const row = queryOne<{ current_stock: number; cost_status: 'pending' | 'ready'; value_minor: number | null; quantity_scaled: number | null }>(
      'SELECT st.current_stock, b.cost_status, b.value_minor, b.quantity_scaled FROM item_stock st JOIN item_cost_balances b ON b.item_id = st.item_id WHERE st.item_id = ?', [itemId])
    if (!row) return null
    let status: CostClassification = row.cost_status
    if (row.current_stock < 0) status = 'negative'
    else { try { legacyQuantity(row.current_stock) } catch { status = 'unsupported' } }
    const avg = status === 'ready' && row.quantity_scaled && row.value_minor != null
      ? storedInteger(averageCostMicros(BigInt(row.value_minor), BigInt(row.quantity_scaled))) : null
    return { status, valueMinor: status === 'ready' ? row.value_minor : null, averageCostMicros: avg }
  },

  classify(): CostClassificationRow[] {
    return query<{ id: string; code: string; current_stock: number; cost_status: 'pending' | 'ready' }>(
      'SELECT i.id, i.code, st.current_stock, b.cost_status FROM items i JOIN item_stock st ON st.item_id = i.id JOIN item_cost_balances b ON b.item_id = i.id ORDER BY i.code'
    ).map((row) => {
      let status: CostClassification = row.cost_status
      if (row.current_stock < 0) status = 'negative'
      else {
        try { legacyQuantity(row.current_stock) } catch { status = 'unsupported' }
      }
      return { itemId: row.id, code: row.code, currentStock: row.current_stock, status }
    })
  },

  /** Establish an explicitly evidenced opening value without changing any stock movement. */
  initialize(input: { itemId: string; quantity: string; value: string; basis: string }): { id: string } {
    const quantity = parseScaled(input.quantity, 4)
    const value = parseScaled(input.value, 2)
    const basis = input.basis.trim()
    if (!basis || basis.length > 1000) throw new Error("请填写不超过 1000 字的成本依据")
    if (quantity === 0n && value !== 0n) throw new Error("零数量的库存金额必须为零")
    if (quantity > 0n) storedInteger(averageCostMicros(value, quantity))
    return transaction(() => {
      const balance = queryOne<BalanceRow>('SELECT * FROM item_cost_balances WHERE item_id = ?', [input.itemId])
      const stock = queryOne<{ current_stock: number }>('SELECT current_stock FROM item_stock WHERE item_id = ?', [input.itemId])
      if (!balance || !stock) throw new Error("物料不存在")
      if (balance.cost_status !== 'pending') throw new Error("成本已初始化")
      if (legacyQuantity(stock.current_stock) !== quantity) throw new Error("初始化数量必须与当前库存一致")
      const id = randomUUID()
      const now = Date.now()
      run('INSERT INTO cost_initializations (id, item_id, quantity_scaled, value_minor, basis, confirmed_at) VALUES (?, ?, ?, ?, ?, ?)',
        [id, input.itemId, storedInteger(quantity), storedInteger(value), basis, now])
      run("UPDATE item_cost_balances SET quantity_scaled = ?, value_minor = ?, cost_status = 'ready', updated_at = ? WHERE item_id = ?",
        [storedInteger(quantity), storedInteger(value), now, input.itemId])
      return { id }
    })
  }
}
