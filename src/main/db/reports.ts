import type { InventoryReport } from '@shared/types'
import { ITEM_TYPES } from '@shared/types'
import { query } from './connection'
import { itemsRepo } from './items'

export const reportsRepo = {
  /** 当前库存价值的只读统计，金额取自已确认的成本余额。 */
  inventory(): InventoryReport {
    const rows = query<{ type: string; itemCount: number; valueMinor: number; pendingCount: number }>(
      `SELECT i.type, COUNT(*) AS itemCount,
              COALESCE(SUM(CASE WHEN b.cost_status = 'ready' THEN b.value_minor ELSE 0 END), 0) AS valueMinor,
              COALESCE(SUM(CASE WHEN b.cost_status = 'pending' THEN 1 ELSE 0 END), 0) AS pendingCount
         FROM items i LEFT JOIN item_cost_balances b ON b.item_id = i.id
        WHERE i.archived_at IS NULL GROUP BY i.type`
    )
    const byTypeMap = new Map(rows.map((row) => [row.type, row]))
    const byType = ITEM_TYPES.map((type) => {
      const row = byTypeMap.get(type.value)
      return { type: type.value, label: type.label, itemCount: row?.itemCount ?? 0, valueMinor: row?.valueMinor ?? 0, pendingCount: row?.pendingCount ?? 0 }
    }).filter((row) => row.itemCount > 0)

    const movements = query<InventoryReport['movements'][number]>(
      `SELECT CASE WHEN reversal_of_id IS NOT NULL THEN 'reversal' ELSE reason END AS category,
              direction, COUNT(*) AS count, COALESCE(SUM(amount_minor), 0) AS amountMinor
         FROM stock_moves WHERE voided_at IS NULL
        GROUP BY 1, 2 ORDER BY direction, category`
    )
    const topValue = itemsRepo.list({ scope: 'active', sort: 'value_desc', limit: 10 }).items
      .filter((item) => item.inventoryValueMinor != null)
      .map((item) => ({
        id: item.id, code: item.code, name: item.name, unit: item.unit,
        currentStock: item.currentStock, valueMinor: item.inventoryValueMinor!
      }))
    return { byType, movements, topValue }
  }
}
