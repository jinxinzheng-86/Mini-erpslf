import { writeFileSync } from 'node:fs'
import type { MoveQuery } from '@shared/types'
import { bomRepo } from '../db/bom'
import { itemsRepo } from '../db/items'
import { movesRepo } from '../db/moves'
import { ordersRepo } from '../db/orders'
import { plansRepo } from '../db/plans'
import { settingsRepo } from '../db/settings'
import { suppliersRepo } from '../db/suppliers'
import { purchaseSuggestions } from './planning'
import { pickListFor } from './packing'
import { round } from '../lib/num'

/**
 * CSV writers for the printable reports.
 *
 * CSV rather than a spreadsheet library on purpose: these are things somebody prints,
 * emails, or opens once — a purchase list, a pick list, a stock register as of today.
 * Writing real .xlsx would mean a dependency and a file format to maintain for output
 * nobody edits.
 */

function escapeCsv(value: unknown): string {
  if (value == null) return ''
  const str = String(value)
  return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str
}

function toCsv(header: string[], rows: unknown[][]): string {
  return [header.join(','), ...rows.map((row) => row.map(escapeCsv).join(','))].join('\n')
}

function stamp(): string {
  return new Date().toISOString().slice(0, 10)
}

/** A title block so a printed report says what it is and when it was true. */
function heading(title: string): string[][] {
  const { companyName } = settingsRepo.getAll()
  const rows: string[][] = []
  if (companyName) rows.push([companyName])
  rows.push([title])
  rows.push([`生成时间 ${new Date().toLocaleString('zh-CN')}`])
  rows.push([])
  return rows
}

function write(path: string, prefixRows: string[][], header: string[], rows: unknown[][]): void {
  const prefix = prefixRows.map((row) => row.map(escapeCsv).join(',')).join('\n')
  writeFileSync(path, `${prefix}\n${toCsv(header, rows)}\n`, 'utf8')
}

export const defaultNames = {
  items: () => `stock-register-${stamp()}.csv`,
  bom: () => `bill-of-materials-${stamp()}.csv`,
  ledger: () => `material-log-${stamp()}.csv`,
  plan: (orderNo: string) => `material-plan-${orderNo}-${stamp()}.csv`,
  pickList: (orderNo: string) => `pick-list-${orderNo}-${stamp()}.csv`,
  purchasing: () => `purchase-list-${stamp()}.csv`,
  supplierParts: (name: string) => `${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-parts-${stamp()}.csv`
}

/**
 * The stock register report — the workbook's Stock_Register sheet, except the numbers
 * are computed rather than kept in 774 rows of formulas, and `Free` and `Committed`
 * are columns it never had.
 */
export function exportItems(path: string): number {
  const items = itemsRepo.exportAll()
  write(
    path,
    heading('库存登记'),
    [
      '物料编码', '物料名称', '单位', '类型', '期初', '入库', '出库',
      '现存量', '已预留', '可用库存', '补货点', '低于补货点',
      '库位', '货架', '首选供应商', '供应商数', '净重', '毛重',
      '包装箱', '每箱数量', '使用清单数', '最近变动'
    ],
    items.map((i) => [
      i.code, i.name, i.unit, i.type, i.openingStock, i.totalInward, i.totalOutward,
      i.currentStock, i.committed, i.freeStock, i.reorderLevel, i.belowReorder ? '是' : '',
      i.location, i.rack, i.supplierName, i.supplierCount, i.netWeight, i.grossWeight,
      i.packingBoxLabel, i.quantityPacked, i.usedInBomCount,
      i.lastMovedAt ? new Date(i.lastMovedAt).toLocaleDateString() : ''
    ])
  )
  return items.length
}

/** One supplier's parts list — what they sell us, and where each one stands. */
export function exportSupplierParts(path: string, supplierId: string): number {
  const detail = suppliersRepo.detail(supplierId)
  if (!detail) return 0

  const prefix = heading(`供应商物料：${detail.supplier.name}`)
  prefix.splice(prefix.length - 1, 0,
    [detail.supplier.contact ?? detail.supplier.phone ?? ''],
    [`${detail.parts.length} 种物料，${detail.preferredCount} 种首选`],
    ['']
  )

  write(
    path,
    prefix,
    ['物料编码', '物料名称', '类型', '供应商编号', '单价', '交货天数', '首选', '可用库存', '补货点', '库位', '货架'],
    detail.parts.map((p) => [
      p.code, p.name, p.type, p.supplierSku, p.unitPrice,
      p.effectiveLeadTimeDays != null ? `${p.effectiveLeadTimeDays} 天` : '',
      p.isPreferredSource ? '是' : '',
      p.freeStock, p.reorderLevel, p.location, p.rack
    ])
  )
  return detail.parts.length
}

export function exportBom(path: string): number {
  const lines = bomRepo.list()
  write(
    path,
    heading('物料清单'),
    ['成品编码', '成品名称', '组件编码', '组件名称', '单位用量', '单位', '损耗率 %', '供应商', '备注'],
    lines.map((l) => [
      l.fgCode, l.fgName, l.rmCode, l.rmName, l.qtyPerUnit, l.rmUnit,
      l.scrapPercent || '', l.supplierName, l.notes
    ])
  )
  return lines.length
}

export function exportLedger(path: string, q: MoveQuery = {}): number {
  const moves = movesRepo.exportRows(q)
  write(
    path,
    heading('库存流水'),
    ['日期', '方向', '原因', '物料编码', '物料名称', '数量', '单位', '参考编号', '订单', '备注', '作废时间', '作废原因'],
    moves.map((m) => [
      new Date(m.movedAt).toLocaleDateString(),
      m.direction === 'in' ? '入库' : '出库',
      m.reason, m.itemCode, m.itemName, m.qty, m.itemUnit,
      m.referenceNo, m.orderNo, m.remarks,
      m.voidedAt ? new Date(m.voidedAt).toLocaleDateString() : '',
      m.voidedReason
    ])
  )
  return moves.length
}

/**
 * One order's material plan. Unlike the workbook's shared planning sheet, this is the
 * plan for *this* order and stays valid when another order is planned.
 */
export function exportPlan(path: string, orderId: string): number {
  const plan = plansRepo.liveWithLines(orderId)
  if (!plan) return 0

  const prefix = heading(`物料计划 — 订单 ${plan.order.orderNo}`)
  prefix.splice(prefix.length - 1, 0,
    [`产品：${plan.order.fgCode} — ${plan.order.fgName}`],
    [`数量：${plan.order.qtyOrdered} ${plan.order.fgUnit}`],
    [`计划时间：${new Date(plan.createdAt).toLocaleString('zh-CN')}`],
    plan.order.dueDate ? [`交期：${new Date(plan.order.dueDate).toLocaleDateString('zh-CN')}`] : ['']
  )

  write(
    path,
    prefix,
    ['层级', '物料编码', '物料名称', '单位', '需求量', '已领用', '可用库存', '缺料量', '库位', '供应商', '联系方式'],
    plan.lines.map((l) => [
      l.depth, l.rmCode, l.rmName, l.rmUnit, l.qtyRequired, l.alreadyIssued,
      l.stockAvailable, l.shortage || '',
      [itemsRepo.getPlain(l.rmItemId)?.location, itemsRepo.getPlain(l.rmItemId)?.rack]
        .filter(Boolean)
        .join(' / '),
      l.supplierName, l.supplierContact ?? l.supplierPhone
    ])
  )
  return plan.lines.length
}

/** The walking route, printed for the store. */
export function exportPickList(path: string, orderId: string): number {
  const list = pickListFor(orderId)
  if (!list) return 0

  const prefix = heading(`拣料清单 — 订单 ${list.orderNo}`)
  prefix.splice(prefix.length - 1, 0,
    [`产品：${list.fgCode} — ${list.fgName} × ${list.qtyOrdered}`],
    [`${list.totalLines} 行，${list.stops.length} 个库位`],
    ['']
  )

  const rows: unknown[][] = []
  for (const stop of list.stops) {
    // A blank label on continuation rows keeps each shelf visually one block.
    stop.lines.forEach((line, index) => {
      rows.push([
        index === 0 ? stop.location : '',
        line.code, line.name, line.qtyToPick, line.unit, line.onHand,
        line.shortfall || '', '' // trailing column is the tick box
      ])
    })
  }
  for (const line of list.unlocated) {
    rows.push(['未设库位', line.code, line.name, line.qtyToPick, line.unit, line.onHand, line.shortfall || '', ''])
  }

  write(path, prefix, ['库位', '物料编码', '物料名称', '领料量', '单位', '现存量', '缺料量', '已拣'], rows)
  return rows.length
}

/**
 * The purchase list, grouped by supplier. This is the report the workbook could not
 * produce at all: its planning sheet held one order, so it could never show that four
 * orders all need the same bracket from the same vendor.
 */
export function exportPurchasing(path: string): number {
  const groups = purchaseSuggestions()
  const rows: unknown[][] = []

  for (const group of groups) {
    group.lines.forEach((line, index) => {
      rows.push([
        index === 0 ? group.supplierName : '',
        index === 0 ? (group.supplierContact ?? group.supplierPhone ?? '') : '',
        index === 0 && group.leadTimeDays != null ? `${group.leadTimeDays} 天` : '',
        line.code,
        line.name,
        line.shortage,
        line.unit,
        line.orderByDate ? new Date(line.orderByDate).toLocaleDateString() : '',
        line.orders.map((o) => `${o.orderNo} (${round(o.qty)})`).join('; ')
      ])
    })
  }

  write(
    path,
    heading('采购清单 — 未完成订单缺料汇总'),
    ['供应商', '联系方式', '交货周期', '物料编码', '物料名称', '缺料量', '单位', '最晚订货日', '需求订单'],
    rows
  )
  return rows.length
}

/** Full snapshot as JSON — the escape hatch, so the data is never trapped in here. */
export function exportJson(path: string, appVersion: string): void {
  writeFileSync(
    path,
    JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        appVersion,
        settings: settingsRepo.getAll(),
        items: itemsRepo.exportAll(),
        bom: bomRepo.list(),
        orders: ordersRepo.exportAll(),
        ledger: movesRepo.list({ includeVoided: true, limit: 2000 }).items,
        purchasing: purchaseSuggestions()
      },
      null,
      2
    ),
    'utf8'
  )
}
