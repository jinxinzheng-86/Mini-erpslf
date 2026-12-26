import type { DocumentDetail, DocumentLine, DocumentQuery, DocumentSummary } from '@shared/types'
import { query, queryOne } from './connection'

/**
 * 只读单据统计：采购入库和普通出库都来自各自已经确认的成本单据，不读取旧订单、
 * BOM 或计划表作为业务流水。这里只聚合显示，不修改任何单据或成本余额。
 */
const DOCUMENTS_SQL = `
  SELECT 'purchase' AS kind, p.id, p.document_no AS documentNo, p.business_date AS businessDate,
         p.status, p.created_at AS createdAt, p.confirmed_at AS confirmedAt, p.remarks, NULL AS reason,
         COALESCE((SELECT SUM(l.amount_minor) FROM purchase_receipt_lines l WHERE l.receipt_id = p.id), 0) AS amountMinor,
         (SELECT COUNT(*) FROM purchase_receipt_lines l WHERE l.receipt_id = p.id) AS lineCount
    FROM purchase_receipts p
  UNION ALL
  SELECT 'issue' AS kind, d.id, d.document_no AS documentNo, d.business_date AS businessDate,
         d.status, d.created_at AS createdAt, d.confirmed_at AS confirmedAt, d.remarks, d.reason,
         COALESCE((SELECT SUM(l.amount_minor) FROM issue_document_lines l WHERE l.document_id = d.id), 0) AS amountMinor,
         (SELECT COUNT(*) FROM issue_document_lines l WHERE l.document_id = d.id) AS lineCount
    FROM issue_documents d`

function summaryFor(kind: 'purchase' | 'issue', id: string): DocumentSummary | undefined {
  return queryOne<DocumentSummary>(`SELECT d.* FROM (${DOCUMENTS_SQL}) d WHERE d.kind = ? AND d.id = ?`, [kind, id])
}

/** 连接原流水与冲销关联，供单据详情显示是否已经冲销。 */
const MOVEMENT_LINK = `
  LEFT JOIN stock_moves rev ON rev.reversal_of_id = l.move_id
  LEFT JOIN inventory_reversals ir ON ir.original_move_id = l.move_id`

export const documentsRepo = {
  list(q: DocumentQuery = {}): { items: DocumentSummary[]; total: number } {
    const where: string[] = []
    const params: unknown[] = []
    if (q.kind && q.kind !== 'all') {
      where.push('d.kind = ?')
      params.push(q.kind)
    }
    if (q.status && q.status !== 'all') {
      where.push('d.status = ?')
      params.push(q.status)
    }
    if (q.search?.trim()) {
      const term = `%${q.search.trim().toLowerCase()}%`
      where.push(`((lower(d.documentNo) LIKE ? OR lower(coalesce(d.remarks, '')) LIKE ?)
        OR EXISTS (SELECT 1 FROM purchase_receipt_lines pl JOIN items pi ON pi.id = pl.item_id
                   WHERE d.kind = 'purchase' AND pl.receipt_id = d.id
                     AND (lower(pi.code) LIKE ? OR lower(pi.name) LIKE ?))
        OR EXISTS (SELECT 1 FROM issue_document_lines il JOIN items ii ON ii.id = il.item_id
                   WHERE d.kind = 'issue' AND il.document_id = d.id
                     AND (lower(ii.code) LIKE ? OR lower(ii.name) LIKE ?)))`)
      params.push(term, term, term, term, term, term)
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''
    const total = queryOne<{ c: number }>(`SELECT COUNT(*) AS c FROM (${DOCUMENTS_SQL}) d ${whereSql}`, params)?.c ?? 0
    const limit = Math.min(Math.max(q.limit ?? 100, 1), 500)
    const offset = Math.max(q.offset ?? 0, 0)
    const items = query<DocumentSummary>(
      `SELECT d.* FROM (${DOCUMENTS_SQL}) d ${whereSql} ORDER BY d.createdAt DESC LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    )
    return { items, total }
  },

  get(kind: 'purchase' | 'issue', id: string): DocumentDetail | null {
    const summary = summaryFor(kind, id)
    if (!summary) return null
    const lines = kind === 'purchase'
      ? query<DocumentLine>(
          `SELECT l.id, l.item_id AS itemId, i.code AS itemCode, i.name AS itemName, i.unit AS itemUnit,
                  l.quantity_scaled AS quantityScaled, l.unit_cost_micros AS unitCostMicros, l.amount_minor AS amountMinor,
                  l.before_quantity_scaled AS beforeQuantityScaled, l.before_value_minor AS beforeValueMinor,
                  l.after_quantity_scaled AS afterQuantityScaled, l.after_value_minor AS afterValueMinor,
                  l.after_average_micros AS afterAverageMicros, l.move_id AS moveId,
                  ir.confirmed_at AS reversedAt, rev.id AS reversalMoveId
             FROM purchase_receipt_lines l
             JOIN items i ON i.id = l.item_id
             ${MOVEMENT_LINK}
            WHERE l.receipt_id = ? ORDER BY l.rowid`,
          [id]
        )
      : query<DocumentLine>(
          `SELECT l.id, l.item_id AS itemId, i.code AS itemCode, i.name AS itemName, i.unit AS itemUnit,
                  l.quantity_scaled AS quantityScaled, l.unit_cost_micros AS unitCostMicros, l.amount_minor AS amountMinor,
                  l.before_quantity_scaled AS beforeQuantityScaled, l.before_value_minor AS beforeValueMinor,
                  l.after_quantity_scaled AS afterQuantityScaled, l.after_value_minor AS afterValueMinor,
                  l.after_average_micros AS afterAverageMicros, l.move_id AS moveId,
                  ir.confirmed_at AS reversedAt, rev.id AS reversalMoveId
             FROM issue_document_lines l
             JOIN items i ON i.id = l.item_id
             ${MOVEMENT_LINK}
            WHERE l.document_id = ? ORDER BY l.rowid`,
          [id]
        )
    return { summary, lines }
  }
}
