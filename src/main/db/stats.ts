import type { DashboardOverview, DashboardStats, DocumentSummary } from '@shared/types'
import { ITEM_TYPES } from '@shared/types'
import { query, queryOne } from './connection'
import { itemsRepo } from './items'
import { movesRepo } from './moves'
import { ordersRepo } from './orders'
import { plansRepo } from './plans'
import { suppliersRepo } from './suppliers'

const DAY = 86_400_000

export const statsRepo = {
  /** 当前启用的库存总览：一次流水聚合 + 两次轻量单据查询，不计算旧 BOM/订单指标。 */
  overview(): DashboardOverview {
    const summary = queryOne<{
      itemCount: number
      inventoryValueMinor: number
      pendingCostCount: number
      belowReorderCount: number
    }>(
      `WITH flow AS (
         SELECT item_id,
           SUM(CASE WHEN direction = 'in' THEN qty ELSE 0 END) AS total_in,
           SUM(CASE WHEN direction = 'out' THEN qty ELSE 0 END) AS total_out
         FROM stock_moves WHERE voided_at IS NULL GROUP BY item_id
       )
       SELECT COUNT(*) AS itemCount,
         COALESCE(SUM(CASE WHEN b.cost_status = 'ready' THEN b.value_minor ELSE 0 END), 0) AS inventoryValueMinor,
         COALESCE(SUM(CASE WHEN b.cost_status = 'pending'
           AND i.opening_stock + COALESCE(f.total_in, 0) - COALESCE(f.total_out, 0) != 0 THEN 1 ELSE 0 END), 0) AS pendingCostCount,
         COALESCE(SUM(CASE WHEN i.reorder_level > 0
           AND i.opening_stock + COALESCE(f.total_in, 0) - COALESCE(f.total_out, 0) - COALESCE(c.committed, 0) <= i.reorder_level
           THEN 1 ELSE 0 END), 0) AS belowReorderCount
       FROM items i
       LEFT JOIN flow f ON f.item_id = i.id
       LEFT JOIN item_committed c ON c.item_id = i.id
       LEFT JOIN item_cost_balances b ON b.item_id = i.id
       WHERE i.archived_at IS NULL`
    )!
    const pendingDocumentCount = queryOne<{ n: number }>(
      `SELECT (SELECT COUNT(*) FROM purchase_receipts WHERE status = 'draft')
            + (SELECT COUNT(*) FROM issue_documents WHERE status = 'draft') AS n`
    )!.n
    const recentDocuments = query<DocumentSummary>(
      `SELECT 'purchase' AS kind, p.id, p.document_no AS documentNo, p.business_date AS businessDate,
              p.status, p.created_at AS createdAt, p.confirmed_at AS confirmedAt, p.remarks,
              NULL AS reason,
              COALESCE((SELECT SUM(l.amount_minor) FROM purchase_receipt_lines l WHERE l.receipt_id = p.id), 0) AS amountMinor,
              (SELECT COUNT(*) FROM purchase_receipt_lines l WHERE l.receipt_id = p.id) AS lineCount
         FROM purchase_receipts p
       UNION ALL
       SELECT 'issue' AS kind, d.id, d.document_no AS documentNo, d.business_date AS businessDate,
              d.status, d.created_at AS createdAt, d.confirmed_at AS confirmedAt, d.remarks,
              d.reason,
              COALESCE((SELECT SUM(l.amount_minor) FROM issue_document_lines l WHERE l.document_id = d.id), 0) AS amountMinor,
              (SELECT COUNT(*) FROM issue_document_lines l WHERE l.document_id = d.id) AS lineCount
         FROM issue_documents d
       ORDER BY createdAt DESC LIMIT 6`
    )
    return { ...summary, pendingDocumentCount, recentDocuments }
  },

  dashboard(): DashboardStats {
    const startOfToday = new Date(new Date().setHours(0, 0, 0, 0)).getTime()

    const count = (sql: string, params: unknown[] = []): number =>
      queryOne<{ c: number }>(sql, params)?.c ?? 0

    // Reorder alerts run on free stock, not on hand: a part fully promised to an open
    // order is not available to the next one, whatever the shelf says.
    const free = 'COALESCE(st.current_stock, i.opening_stock) - COALESCE(c.committed, 0)'
    const stockJoin = `
      FROM items i
      LEFT JOIN item_stock st    ON st.item_id = i.id
      LEFT JOIN item_committed c ON c.item_id = i.id
      WHERE i.archived_at IS NULL`

    const belowReorderCount = count(
      `SELECT COUNT(*) AS c ${stockJoin} AND i.reorder_level > 0 AND ${free} <= i.reorder_level`
    )

    const reorderList = itemsRepo
      .list({ stockFilter: 'below_reorder', sort: 'shortfall', limit: 10 })
      .items.map((item) => ({
        code: item.code,
        name: item.name,
        unit: item.unit,
        freeStock: item.freeStock,
        reorderLevel: item.reorderLevel
      }))

    const inventory = queryOne<{ value: number; nonzero: number; pending: number }>(
      `SELECT COALESCE(SUM(CASE WHEN b.cost_status='ready' THEN b.value_minor ELSE 0 END),0) value,
       COALESCE(SUM(CASE WHEN st.current_stock>0 THEN 1 ELSE 0 END),0) nonzero,
       COALESCE(SUM(CASE WHEN b.cost_status='pending' AND st.current_stock!=0 THEN 1 ELSE 0 END),0) pending
       FROM items i JOIN item_stock st ON st.item_id=i.id
       LEFT JOIN item_cost_balances b ON b.item_id=i.id WHERE i.archived_at IS NULL`
    )!

    return {
      itemCount: itemsRepo.count(),
      inventoryValueMinor: inventory.value,
      nonzeroStockCount: inventory.nonzero,
      pendingCostCount: inventory.pending,
      // Only types actually in use are reported, so a shop that never holds assets is
      // not shown a permanent zero.
      byType: ITEM_TYPES.map((t) => ({ type: t.value, label: t.label, count: itemsRepo.count(t.value) })).filter(
        (t) => t.count > 0
      ),
      supplierCount: suppliersRepo.list().length,
      itemsWithoutSupplier: count(
        `SELECT COUNT(*) AS c ${stockJoin} AND NOT EXISTS (SELECT 1 FROM item_suppliers x WHERE x.item_id = i.id)`
      ),
      itemsWithAlternateSuppliers: count(
        `SELECT COUNT(*) AS c ${stockJoin} AND (SELECT COUNT(*) FROM item_suppliers x WHERE x.item_id = i.id) > 1`
      ),
      belowReorderCount,
      negativeStockCount: movesRepo.negativeStockCount(),
      noReorderLevelCount: count(`SELECT COUNT(*) AS c ${stockJoin} AND i.reorder_level <= 0`),
      openOrderCount: ordersRepo.openCount(),
      ordersWithShortage: plansRepo.ordersWithShortage(),
      totalShortageLines: plansRepo.totalShortageLines(),
      movesThisWeek: movesRepo.countSince(startOfToday - 6 * DAY),
      orphanItemCount: itemsRepo.orphans().length,
      activityByDay: movesRepo.activityByDay(14),
      topShortages: plansRepo.topShortages(8),
      reorderList
    }
  }
}
