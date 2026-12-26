import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { query, queryOne, run, transaction } from '../db/connection'
import { itemsRepo } from '../db/items'
import { itemSuppliersRepo } from '../db/item-suppliers'
import { suppliersRepo } from '../db/suppliers'
import { settingsRepo } from '../db/settings'
import { readXlsx } from '../lib/xlsx'
import { createBackup } from './backup'
import { log } from '../lib/log'
import type { ItemType } from '@shared/types'
import type { ItemInput } from '@shared/api'
import type { ItemImportCounts, ItemImportMode, ItemImportPreview, ItemImportPreviewRow, ItemImportResult } from '@shared/item-import'
import {
  COMMON_ITEM_UNITS, ITEM_IMPORT_CLEARABLE_FIELDS, ITEM_IMPORT_HEADERS, ITEM_IMPORT_REQUIRED_HEADERS, ITEM_IMPORT_SHEET
} from '@shared/item-import'
import { ITEM_TYPES } from '@shared/types'

interface RawImportRow { rowNumber: number; cells: Record<string, string> }
interface ImportSession { token: string; file: string; fileName: string; sha256: string; rows: RawImportRow[]; mode: ItemImportMode }
interface PlannedRow extends ItemImportPreviewRow {
  newInput?: ItemInput
  supplierId?: string
  update?: { itemId: string; patch: Partial<ItemInput>; supplierId?: string }
}
interface ImportPlan { counts: ItemImportCounts; rows: PlannedRow[] }
interface InventoryCheckRow {
  id: string
  opening_stock: number
  current_stock: number
  quantity_scaled: number | null
  value_minor: number | null
  cost_status: string
  move_count: number
}
interface InventoryFingerprint {
  items: Map<string, InventoryCheckRow>
  moves: number
  receipts: number
  issues: number
  reversals: number
  costInitializations: number
}

let session: ImportSession | null = null
const hashFile = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex')
const byLower = (text: string): string => text.trim().toLowerCase()

function readRawRows(file: string): RawImportRow[] {
  const parsed = readXlsx(readFileSync(file))
  const sheet = parsed.sheets.get(ITEM_IMPORT_SHEET)
  if (!sheet) throw new Error('缺少工作表「' + ITEM_IMPORT_SHEET + '」。请使用 StockFlow 导出的 Excel 模板。')
  const header = sheet.get(1)
  if (!header) throw new Error('「物料档案」缺少表头行')
  const colByHeader = new Map<string, string>()
  for (const [letter, raw] of header) {
    const name = raw.trim()
    if (!name) continue
    if (!(ITEM_IMPORT_HEADERS as readonly string[]).includes(name)) throw new Error('表头不匹配：存在未知列「' + name + '」')
    if (colByHeader.has(name)) throw new Error('表头不匹配：存在重复列「' + name + '」')
    colByHeader.set(name, letter)
  }
  const missing = ITEM_IMPORT_REQUIRED_HEADERS.filter((name) => !colByHeader.has(name))
  if (missing.length) throw new Error('表头不匹配：缺少列「' + missing.join('」「') + '」')
  const rows: RawImportRow[] = []
  const rowNumbers = [...sheet.keys()].filter((row) => row >= 2).sort((a, b) => a - b)
  for (const rowNumber of rowNumbers) {
    const cells: Record<string, string> = {}
    let nonBlank = false
    for (const name of ITEM_IMPORT_HEADERS) {
      const letter = colByHeader.get(name)
      const value = (letter ? sheet.get(rowNumber)?.get(letter) ?? '' : '').trim()
      cells[name] = value
      if (value) nonBlank = true
    }
    if (nonBlank) rows.push({ rowNumber, cells })
  }
  if (rows.length > 20000) throw new Error('单个文件超过 20,000 个数据行，请拆分后导入')
  if (!rows.length) throw new Error('文件中没有可导入的数据行')
  return rows
}

function typeMap(): Map<string, ItemType> {
  const map = new Map<string, ItemType>()
  for (const type of ITEM_TYPES) {
    map.set(byLower(type.value), type.value)
    map.set(byLower(type.label), type.value)
    map.set(byLower(`${type.label}(${type.value})`), type.value)
    map.set(byLower(`${type.label}（${type.value}）`), type.value)
  }
  return map
}

function parseBoolean(raw: string, label: string): boolean | undefined {
  const value = raw.trim().toLowerCase()
  if (!value) return undefined
  if (['是', '1', 'true', 'yes', 'y'].includes(value)) return true
  if (['否', '0', 'false', 'no', 'n'].includes(value)) return false
  throw new Error(label + '仅允许填写「是」或「否」')
}

/** 补货阈值是数量字段：非负、最多四位小数；返回保存到既有 REAL 列的值。 */
function parseReorder(raw: string): number {
  const text = raw.replace(/[,，\s]/g, '')
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) throw new Error('补货预警数量必须是非负数值')
  const value = Number(text)
  if (!Number.isFinite(value) || value < 0 || value > 9_000_000_000_000) throw new Error('补货预警数量超出支持范围')
  const rounded = Number(value.toFixed(4))
  if (Math.abs(value - rounded) > 1e-9) throw new Error('补货预警数量最多 4 位小数')
  return rounded
}

function allowedUnits(): Map<string, string> {
  const map = new Map<string, string>()
  const units = [...COMMON_ITEM_UNITS, ...itemsRepo.units(), settingsRepo.getAll().defaultUnit, '个', 'Nos.']
  for (const unit of units) {
    const value = String(unit ?? '').trim()
    if (value && value.length <= 50) map.set(value.toLowerCase(), value)
  }
  return map
}

function planRows(rows: RawImportRow[], mode: ItemImportMode): ImportPlan {
  const codes = rows.map((row) => row.cells['物料编码'] ?? '').filter(Boolean)
  const existing = itemsRepo.mapByCodes(codes)
  const preferred = new Map(
    query<{ item_id: string; supplier_id: string }>('SELECT item_id, supplier_id FROM item_suppliers WHERE is_preferred = 1')
      .map((link) => [link.item_id, link.supplier_id])
  )
  const suppliers = new Map(suppliersRepo.list().map((supplier) => [supplier.name.trim().toLowerCase(), supplier.id]))
  const types = typeMap()
  const units = allowedUnits()
  const clearable = new Set<string>(ITEM_IMPORT_CLEARABLE_FIELDS)
  const duplicateRows = new Map<string, number[]>()
  for (const row of rows) {
    const key = byLower(row.cells['物料编码'] ?? '')
    if (!key) continue
    const list = duplicateRows.get(key) ?? []
    list.push(row.rowNumber)
    duplicateRows.set(key, list)
  }
  const planned: PlannedRow[] = []
  let newCount = 0, updateCount = 0, unchangedCount = 0, skippedExistingCount = 0, errorCount = 0

  for (const row of rows) {
    const value = (name: string): string => row.cells[name] ?? ''
    const code = value('物料编码').trim()
    const nameInput = value('物料名称')
    const errors: string[] = []
    if (!code) errors.push('物料编码不能为空')
    const clashes = code ? duplicateRows.get(byLower(code)) ?? [] : []
    if (clashes.length > 1) errors.push('文件内物料编码重复：' + code + '（第 ' + clashes.join('、') + ' 行）')
    if (code.length > 200) errors.push('物料编码过长')
    const clear = new Set<string>()
    const clearRaw = value('清空字段')
    if (clearRaw) {
      for (const part of clearRaw.split(/[|｜]/)) {
        const token = part.trim()
        if (!token) continue
        if (!clearable.has(token)) errors.push('不支持通过「清空字段」清空「' + token + '」（可清空：' + ITEM_IMPORT_CLEARABLE_FIELDS.join('、') + '）')
        else clear.add(token)
      }
    }
    let typeInput: ItemType | undefined
    const typeRaw = value('物料类型')
    if (typeRaw) {
      typeInput = types.get(byLower(typeRaw))
      if (!typeInput) errors.push('物料类型不合法：' + typeRaw)
    }
    let unitInput: string | undefined
    const unitRaw = value('单位')
    if (unitRaw) {
      unitInput = units.get(unitRaw.toLowerCase())
      if (!unitInput) errors.push('单位不合法：' + unitRaw + '（仅允许常用单位或数据库中已有单位）')
    }
    let reorderInput: number | undefined
    const reorderRaw = value('补货预警数量')
    if (reorderRaw) {
      try { reorderInput = parseReorder(reorderRaw) } catch (error) { errors.push(error instanceof Error ? error.message : String(error)) }
    }
    let supplierIdInput: string | undefined
    const supplierName = value('供应商')
    if (supplierName) {
      supplierIdInput = suppliers.get(supplierName.trim().toLowerCase())
      if (!supplierIdInput) errors.push('供应商不存在：' + supplierName + '（请先在供应商管理中新建）')
    }
    let categoryPendingInput: boolean | undefined, unitPendingInput: boolean | undefined
    try { categoryPendingInput = parseBoolean(value('待分类状态'), '待分类状态') } catch (error) { errors.push(error instanceof Error ? error.message : String(error)) }
    try { unitPendingInput = parseBoolean(value('待确认单位状态'), '待确认单位状态') } catch (error) { errors.push(error instanceof Error ? error.message : String(error)) }

    if (errors.length) {
      errorCount++
      planned.push({ rowNumber: row.rowNumber, code: code || '（空）', name: nameInput, action: 'error', message: errors.join('；') })
      continue
    }
    const current = code ? existing.get(byLower(code)) : undefined
    if (current && mode === 'create_only') {
      unchangedCount++
      skippedExistingCount++
      planned.push({ rowNumber: row.rowNumber, code, name: current.name, action: 'skipped', message: '已存在，新增模式跳过，不修改已有物料' })
      continue
    }
    const cleared = (name: string): boolean => clear.has(name)
    const spec = cleared('规格型号') ? null : (value('规格型号') || current?.specification || null)
    const sourceCategory = cleared('原始商品类别') ? null : (value('原始商品类别') || current?.sourceCategory || null)
    const notes = cleared('备注') ? null : (value('备注') || current?.notes || null)
    const location = cleared('库位') ? null : (value('库位') || current?.location || null)
    const rack = cleared('货架') ? null : (value('货架') || current?.rack || null)

    if (!current) {
      let type = typeInput
      let categoryPending: boolean
      if (type === undefined) {
        if (categoryPendingInput === false) {
          errorCount++
          planned.push({ rowNumber: row.rowNumber, code, name: nameInput || code, action: 'error', message: '新物料待分类状态为否时必须填写物料类型' })
          continue
        }
        type = 'RM'
        categoryPending = true
      } else {
        categoryPending = categoryPendingInput ?? false
      }
      let unit = unitInput
      let unitPending: boolean
      if (unit === undefined) {
        if (unitPendingInput === false) {
          errorCount++
          planned.push({ rowNumber: row.rowNumber, code, name: nameInput || code, action: 'error', message: '新物料待确认单位状态为否时必须填写单位' })
          continue
        }
        unit = settingsRepo.getAll().defaultUnit.trim() || '个'
        unitPending = true
      } else {
        unitPending = unitPendingInput ?? false
      }
      const reorderLevel = cleared('补货预警数量') ? 0 : (reorderInput ?? 0)
      const input: ItemInput = {
        code, name: nameInput || code, unit, type, specification: spec, sourceCategory, notes, location, rack,
        reorderLevel, categoryPending, unitPending
      }
      newCount++
      // 新行供应商单独保存，执行时再设为首选供应商。旧 preferred 映射只用于更新行。
      planned.push({ rowNumber: row.rowNumber, code, name: input.name, action: 'create', message: '新增物料', newInput: input, supplierId: supplierIdInput })
      continue
    }

    const nextName = nameInput || current.name
    const nextType = typeInput ?? current.type
    const nextCategoryPending = typeInput !== undefined
      ? categoryPendingInput ?? false
      : categoryPendingInput !== undefined ? categoryPendingInput : !!current.categoryPending
    const nextUnit = unitInput !== undefined ? unitInput : current.unit
    const nextUnitPending = unitInput !== undefined
      ? unitPendingInput ?? false
      : unitPendingInput !== undefined ? unitPendingInput : !!current.unitPending
    const nextReorder = cleared('补货预警数量') ? 0 : (reorderInput !== undefined ? reorderInput : current.reorderLevel)
    const fields: string[] = []
    const patch: Partial<ItemInput> = {}
    if (nextName !== current.name) { fields.push('物料名称'); patch.name = nextName }
    if (spec !== (current.specification ?? null)) { fields.push('规格型号'); patch.specification = spec }
    if (nextUnit !== current.unit) { fields.push('单位'); patch.unit = nextUnit }
    if (nextType !== current.type) { fields.push('物料类型'); patch.type = nextType }
    if (sourceCategory !== (current.sourceCategory ?? null)) { fields.push('原始商品类别'); patch.sourceCategory = sourceCategory }
    if (notes !== (current.notes ?? null)) { fields.push('备注'); patch.notes = notes }
    if (location !== (current.location ?? null)) { fields.push('库位'); patch.location = location }
    if (rack !== (current.rack ?? null)) { fields.push('货架'); patch.rack = rack }
    if (nextReorder !== current.reorderLevel) { fields.push('补货预警数量'); patch.reorderLevel = nextReorder }
    if (nextCategoryPending !== !!current.categoryPending) { fields.push('待分类状态'); patch.categoryPending = nextCategoryPending }
    if (nextUnitPending !== !!current.unitPending) { fields.push('待确认单位状态'); patch.unitPending = nextUnitPending }
    const oldPreferred = preferred.get(current.id)
    const supplierChanged = !!supplierIdInput && supplierIdInput !== oldPreferred
    if (supplierChanged) fields.push('供应商')
    if (!fields.length) {
      unchangedCount++
      planned.push({ rowNumber: row.rowNumber, code, name: current.name, action: 'unchanged', message: '无变化' })
      continue
    }
    updateCount++
    planned.push({
      rowNumber: row.rowNumber, code, name: nextName, action: 'update', message: '更新：' + fields.join('、'),
      update: { itemId: current.id, patch, supplierId: supplierChanged ? supplierIdInput : undefined }
    })
  }
  return {
    counts: { totalRows: rows.length, newCount, updateCount, unchangedCount, skippedExistingCount, errorCount },
    rows: planned
  }
}

function previewFor(current: ImportSession): ItemImportPreview {
  const plan = planRows(current.rows, current.mode)
  return {
    token: current.token, fileName: current.fileName, fileSha256: current.sha256, mode: current.mode,
    sheetName: ITEM_IMPORT_SHEET, counts: plan.counts,
    rows: plan.rows.map((row) => ({ rowNumber: row.rowNumber, code: row.code, name: row.name, action: row.action, message: row.message }))
  }
}

function validateMode(mode: ItemImportMode): void {
  if (mode !== 'create_only' && mode !== 'upsert') throw new Error('导入模式无效')
}

function inventoryFingerprint(): InventoryFingerprint {
  const items = query<InventoryCheckRow>(
    `SELECT i.id, i.opening_stock, st.current_stock, b.quantity_scaled, b.value_minor, b.cost_status,
            (SELECT COUNT(*) FROM stock_moves m WHERE m.item_id = i.id) AS move_count
       FROM items i
       JOIN item_stock st ON st.item_id = i.id
       JOIN item_cost_balances b ON b.item_id = i.id
      ORDER BY i.id`
  )
  const count = (table: string): number => queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM ' + table)!.n
  return {
    items: new Map(items.map((row) => [row.id, row])),
    moves: count('stock_moves'), receipts: count('purchase_receipts'), issues: count('issue_documents'),
    reversals: count('inventory_reversals'), costInitializations: count('cost_initializations')
  }
}

function verifyInventoryUnchanged(before: InventoryFingerprint, createdIds: string[]): void {
  const after = inventoryFingerprint()
  for (const [id, old] of before.items) {
    const next = after.items.get(id)
    if (!next || JSON.stringify(next) !== JSON.stringify(old))
      throw new Error('导入前后库存/成本快照核对失败：已有物料的数量、金额或流水发生了变化')
  }
  for (const id of createdIds) {
    const row = after.items.get(id)
    if (!row || row.opening_stock !== 0 || row.current_stock !== 0 || row.move_count !== 0 ||
        row.quantity_scaled !== 0 || row.value_minor !== 0 || row.cost_status !== 'ready')
      throw new Error('新增物料的库存/成本必须为零且没有流水，导入已回滚')
  }
  if (before.moves !== after.moves || before.receipts !== after.receipts || before.issues !== after.issues ||
      before.reversals !== after.reversals || before.costInitializations !== after.costInitializations)
    throw new Error('导入前后业务流水数量发生变化，导入已回滚')
  log.info('item-import', `inventory-check passed existing=${before.items.size} moves=${after.moves}`)
}

export const itemImportService = {
  preview(file: string, mode: ItemImportMode): ItemImportPreview {
    validateMode(mode)
    const rows = readRawRows(file)
    const current: ImportSession = { token: randomUUID(), file, fileName: basename(file), sha256: hashFile(file), rows, mode }
    session = current
    return previewFor(current)
  },

  setMode(token: string, mode: ItemImportMode): ItemImportPreview {
    validateMode(mode)
    if (!session || session.token !== token) throw new Error('预览已失效，请重新选择 Excel 文件')
    session.mode = mode
    return previewFor(session)
  },

  execute(token: string, userDataPath: string): ItemImportResult {
    if (!session || session.token !== token) throw new Error('预览已失效，请重新选择 Excel 文件')
    const current = session
    validateMode(current.mode)
    if (hashFile(current.file) !== current.sha256) throw new Error('Excel 文件已在预览后发生变化，请重新选择')
    const plan = planRows(current.rows, current.mode)
    if (plan.counts.errorCount) throw new Error('存在 ' + plan.counts.errorCount + ' 行错误，不允许执行整批导入，请修正后重新选择文件')
    const backup = createBackup(userDataPath, 'before-item-import', false)
    if (!backup) throw new Error('导入前自动备份失败，未执行导入')
    const before = inventoryFingerprint()
    const importedAt = Date.now()
    const batchId = randomUUID()
    const createdIds: string[] = []
    transaction(() => {
      const fresh = planRows(current.rows, current.mode)
      if (fresh.counts.errorCount) throw new Error('导入前校验出现错误，已取消')
      for (const row of fresh.rows) {
        if (row.action === 'create') {
          const input = row.newInput!
          const created = itemsRepo.create(input)
          if (created.duplicate) throw new Error('物料编码已存在：' + input.code)
          createdIds.push(created.item.id)
          const supplierId = row.supplierId
          if (supplierId) {
            const linked = itemSuppliersRepo.attach(created.item.id, supplierId, { isPreferred: true })
            if (!linked.ok) throw new Error(linked.error ?? '关联供应商失败：' + input.code)
          }
        } else if (row.action === 'update' && row.update) {
          const { itemId, patch, supplierId } = row.update
          itemsRepo.update(itemId, patch)
          if (supplierId) {
            const linked = itemSuppliersRepo.attach(itemId, supplierId, { isPreferred: true })
            if (!linked.ok) throw new Error(linked.error ?? '更新首选供应商失败：' + row.code)
          }
        }
      }
      verifyInventoryUnchanged(before, createdIds)
      const c = fresh.counts
      run(`INSERT INTO item_import_batches
        (id, source_name, source_sha256, mode, imported_at, total_rows, new_count, update_count,
         unchanged_count, skipped_existing_count, error_count, backup_path)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [batchId, current.fileName, current.sha256, current.mode, importedAt, c.totalRows, c.newCount, c.updateCount,
          c.unchangedCount, c.skippedExistingCount, c.errorCount, backup.path])
      const actual = queryOne<{ new_count: number; update_count: number }>('SELECT new_count, update_count FROM item_import_batches WHERE id = ?', [batchId])
      if (!actual || actual.new_count !== c.newCount || actual.update_count !== c.updateCount) throw new Error('导入批次核对失败')
    })
    session = null
    log.info('item-import', `completed batch=${batchId} file=${current.fileName} new=${plan.counts.newCount} updated=${plan.counts.updateCount} unchanged=${plan.counts.unchangedCount}`)
    return {
      batchId, fileName: current.fileName, fileSha256: current.sha256, mode: current.mode, importedAt,
      counts: plan.counts, backupPath: backup.path
    }
  },

  errorReport(token: string): string {
    if (!session || session.token !== token) throw new Error('预览已失效，请重新选择 Excel 文件')
    const preview = previewFor(session)
    const errors = preview.rows.filter((row) => row.action === 'error')
    if (!errors.length) throw new Error('当前预览没有错误行')
    const quote = (text: unknown): string => '"' + String(text ?? '').replace(/"/g, '""') + '"'
    const lines = [['行号', '物料编码', '物料名称', '错误原因'], ...errors.map((row) => [row.rowNumber, row.code, row.name, row.message])]
    return '\uFEFF' + lines.map((line) => line.map(quote).join(',')).join('\r\n') + '\r\n'
  }
}
