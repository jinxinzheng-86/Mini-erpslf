import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase, closeDatabase, getDb, query, queryOne } from '../src/main/db/connection.ts'
import { itemsRepo } from '../src/main/db/items.ts'
import { suppliersRepo } from '../src/main/db/suppliers.ts'
import { itemSuppliersRepo } from '../src/main/db/item-suppliers.ts'
import { settingsRepo } from '../src/main/db/settings.ts'
import { purchaseService } from '../src/main/services/purchase.ts'
import { issueService } from '../src/main/services/issues.ts'
import { exportItemTemplate } from '../src/main/services/item-excel.ts'
import { itemImportService } from '../src/main/services/item-import.ts'
import { readXlsxFile } from '../src/main/lib/xlsx.ts'
import { writeXlsx } from '../src/main/lib/xlsx.ts'
import { ITEM_IMPORT_HEADERS, ITEM_IMPORT_REQUIRED_HEADERS, ITEM_IMPORT_SHEET, ITEM_IMPORT_HELP_SHEET } from '../src/shared/item-import.ts'

let serial = 0
const header = [...ITEM_IMPORT_HEADERS]
const blankRow = (patch) => ({
  '物料编码': '', '物料名称': '', '规格型号': '', '单位': '个', '物料类型': '原材料', '原始商品类别': '',
  '备注': '', '补货预警数量': '', '供应商': '', '待分类状态': '', '待确认单位状态': '', '清空字段': '', ...patch
})
function writeImport(file, rows, renameHeader) {
  const h = header.map((name) => renameHeader?.[name] ?? name)
  writeXlsx(file, [
    { name: ITEM_IMPORT_SHEET, rows: [h, ...rows.map((row) => header.map((name) => row[name] ?? ''))], header: true },
    { name: ITEM_IMPORT_HELP_SHEET, rows: [['测试用模板说明']] }
  ])
  return file
}
function fixture(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'stockflow-item-import-test-'))
  try { openDatabase(dir); fn(dir) } finally { closeDatabase(); rmSync(dir, { recursive: true, force: true }) }
}
function buy(itemId, qty, cost, no) {
  const draft = purchaseService.createDraft({ documentNo: 'IMP-BUY-' + no, businessDate: 1000 + no, lines: [{ itemId, quantity: qty, unitCost: cost }] })
  purchaseService.confirm(draft.id)
}
function sell(itemId, qty, no) {
  const draft = issueService.createDraft({ documentNo: 'IMP-SELL-' + no, businessDate: 3000, reason: 'sale', lines: [{ itemId, quantity: qty }] })
  issueService.confirm(draft.id)
}
function balanceOf(itemId) {
  const b = queryOne('SELECT b.quantity_scaled,b.value_minor,b.cost_status FROM item_cost_balances b WHERE b.item_id=?', [itemId])
  const s = queryOne('SELECT current_stock FROM item_stock WHERE item_id=?', [itemId])
  const moves = queryOne('SELECT COUNT(*) n FROM stock_moves WHERE item_id=?', [itemId]).n
  return { ...b, current_stock: s.current_stock, moves }
}
const snapshotCounts = () => ({
  items: queryOne('SELECT COUNT(*) n FROM items').n,
  stock_moves: queryOne('SELECT COUNT(*) n FROM stock_moves').n,
  receipts: queryOne('SELECT COUNT(*) n FROM purchase_receipts').n,
  issues: queryOne('SELECT COUNT(*) n FROM issue_documents').n,
  reversals: queryOne('SELECT COUNT(*) n FROM inventory_reversals').n,
  batches: queryOne('SELECT COUNT(*) n FROM item_import_batches').n
})

test('模板导出真实 xlsx：含表头、说明和当前数据，可读取并往返无变化', () => fixture((dir) => {
  suppliersRepo.create({ name: '华东供应商' })
  const a = itemsRepo.create({ code: 'T-001', name: '中文名称 & <特殊> "引号"', specification: 'A-1/2 mm', unit: '个', type: 'RM', openingStock: 0, notes: '第一行\n第二行', reorderLevel: 12.5, sourceCategory: '原材', location: '库区 A-01', rack: 'R-12', suppliers: [{ supplierId: suppliersRepo.byName('华东供应商').id, isPreferred: true }] }).item
  const file = join(dir, 'StockFlow-物料档案模板.xlsx')
  assert.equal(exportItemTemplate(file), 1)
  const parsed = readXlsxFile(file)
  assert.deepEqual(parsed.sheetNames, [ITEM_IMPORT_SHEET, ITEM_IMPORT_HELP_SHEET])
  const rows = parsed.sheets.get(ITEM_IMPORT_SHEET)
  assert.deepEqual(header.map((_, i) => rows.get(1).get(String.fromCharCode(65 + i))), header)
  assert.equal(rows.get(2).get('A'), 'T-001')
  assert.equal(rows.get(2).get('B'), a.name)
  assert.equal(rows.get(2).get('G'), '第一行\n第二行')
  assert.equal(rows.get(2).get('H'), '12.5')
  assert.equal(rows.get(2).get('I'), '华东供应商')
  assert.equal(rows.get(2).get('L'), '库区 A-01')
  assert.equal(rows.get(2).get('M'), 'R-12')
  assert.ok(parsed.sheets.get(ITEM_IMPORT_HELP_SHEET).get(1).get('A').includes('使用说明'))
  assert.ok(Array.from(parsed.sheets.get(ITEM_IMPORT_HELP_SHEET).values()).some((row) => row.get('A') === '库位'))
  const before = structuredClone(snapshotCounts())
  const p = itemImportService.preview(file, 'upsert')
  assert.deepEqual(p.counts, { totalRows: 1, newCount: 0, updateCount: 0, unchangedCount: 1, skippedExistingCount: 0, errorCount: 0 }, '导出值再导入应为无变化')
  const r = itemImportService.execute(p.token, dir)
  assert.equal(r.counts.newCount, 0)
  assert.equal(r.counts.updateCount, 0)
  assert.equal(r.counts.unchangedCount, 1)
  assert.deepEqual(snapshotCounts(), { ...before, batches: before.batches + 1 })
  assert.equal(itemsRepo.byCode('T-001').name, a.name)
  const batch = queryOne('SELECT * FROM item_import_batches WHERE id=?', [r.batchId])
  assert.equal(batch.source_name, 'StockFlow-物料档案模板.xlsx')
  assert.equal(batch.total_rows, 1); assert.equal(batch.error_count, 0); assert.ok(readFileSync(r.backupPath).length > 0)
}))

test('Excel 新增：中文、特殊字符、小数补货阈值、待分类与待确认单位、首选供应商', () => fixture((dir) => {
  settingsRepo.update({ defaultUnit: '个' })
  const sup = suppliersRepo.create({ name: '苏州电子' })
  const file = writeImport(join(dir, 'new.xlsx'), [
    blankRow({ '物料编码': 'NEW-001', '物料名称': '传感器 <A&B> "高精度"', '规格型号': '0.25–4.20 mA / ±0.1%', '单位': '只', '物料类型': '成品', '原始商品类别': '自制成品', '备注': '含换行\n与|竖线|及小数点 12.3456', '补货预警数量': '12.3456', '供应商': '苏州电子', '库位': '华东仓 A 区/2 排 & 靠门', '货架': 'A-03-2' }),
    blankRow({ '物料编码': 'NEW-002', '物料名称': '待分类物料', '规格型号': '', '单位': '', '物料类型': '', '备注': '待确认单位', '补货预警数量': '0.125' })
  ])
  const p = itemImportService.preview(file, 'upsert')
  assert.deepEqual(p.counts, { totalRows: 2, newCount: 2, updateCount: 0, unchangedCount: 0, skippedExistingCount: 0, errorCount: 0 })
  const r = itemImportService.execute(p.token, dir)
  assert.equal(r.counts.newCount, 2)
  const one = itemsRepo.byCode('NEW-001')
  assert.equal(one.name, '传感器 <A&B> "高精度"')
  assert.equal(one.specification, '0.25–4.20 mA / ±0.1%')
  assert.equal(one.unit, '只'); assert.equal(one.type, 'FG'); assert.equal(one.sourceCategory, '自制成品')
  assert.equal(one.notes, '含换行\n与|竖线|及小数点 12.3456'); assert.equal(one.reorderLevel, 12.3456)
  assert.equal(one.categoryPending, false); assert.equal(one.unitPending, false); assert.equal(one.openingStock, 0)
  assert.equal(one.location, '华东仓 A 区/2 排 & 靠门'); assert.equal(one.rack, 'A-03-2')
  assert.equal(itemSuppliersRepo.preferredFor(one.id), sup.id)
  assert.deepEqual(balanceOf(one.id), { quantity_scaled: 0, value_minor: 0, cost_status: 'ready', current_stock: 0, moves: 0 })
  const two = itemsRepo.byCode('NEW-002')
  assert.equal(two.type, 'RM'); assert.equal(two.categoryPending, true)
  assert.equal(two.unit, '个'); assert.equal(two.unitPending, true); assert.equal(two.reorderLevel, 0.125)
  assert.equal(two.location, null); assert.equal(two.rack, null)
  assert.equal(balanceOf(two.id).current_stock, 0); assert.equal(balanceOf(two.id).moves, 0)
}))

test('更新已有基础字段，空白保留原值，清空字段显式清空；库存/成本/流水完全不变', () => fixture((dir) => {
  const sup1 = suppliersRepo.create({ name: '原供应商' }); const sup2 = suppliersRepo.create({ name: '新首选供应商' })
  const made = itemsRepo.create({ code: 'UPD-001', name: '原名称', specification: '原规格', sourceCategory: '原类别', unit: '个', type: 'RM', reorderLevel: 10, notes: '原备注', openingStock: 0, location: '旧库位 A-01', rack: '旧货架 R-01', suppliers: [{ supplierId: sup1.id, isPreferred: true }] })
  const id = made.item.id
  buy(id, '10', '100', 1); buy(id, '10', '120', 2); sell(id, '5', 1)
  const beforeBalance = balanceOf(id)
  const beforeCounts = snapshotCounts()
  assert.equal(beforeBalance.value_minor, 165000)
  const blankFile = writeImport(join(dir, 'blank.xlsx'), [blankRow({ '物料编码': 'UPD-001', '物料名称': '', '规格型号': '', '单位': '', '物料类型': '', '原始商品类别': '', '备注': '', '补货预警数量': '', '供应商': '', '待分类状态': '', '待确认单位状态': '', '清空字段': '' })])
  const blankPreview = itemImportService.preview(blankFile, 'upsert')
  assert.equal(blankPreview.counts.unchangedCount, 1)
  assert.equal(itemsRepo.byCode('UPD-001').name, '原名称')
  assert.equal(itemsRepo.getPlain(id).location, '旧库位 A-01'); assert.equal(itemsRepo.getPlain(id).rack, '旧货架 R-01')
  itemImportService.execute(blankPreview.token, dir)

  const file = writeImport(join(dir, 'update.xlsx'), [blankRow({ '物料编码': ' upd-001 ', '物料名称': '更新后的名称', '规格型号': '新规格', '单位': '台', '物料类型': '成品(FG)', '原始商品类别': '新类别', '备注': '更新备注 & 特殊<字符>', '补货预警数量': '7.125', '供应商': '新首选供应商', '待分类状态': '否', '待确认单位状态': '否', '库位': '新库位 B-02', '货架': '新货架 S-08' })])
  const p = itemImportService.preview(file, 'upsert')
  assert.equal(p.counts.updateCount, 1); assert.equal(p.counts.newCount, 0); assert.equal(p.counts.errorCount, 0)
  assert.match(p.rows[0].message, /物料名称/); assert.match(p.rows[0].message, /供应商/)
  assert.match(p.rows[0].message, /库位/); assert.match(p.rows[0].message, /货架/)
  const r = itemImportService.execute(p.token, dir)
  assert.equal(r.counts.updateCount, 1)
  const row = itemsRepo.getPlain(id)
  assert.equal(row.code, 'UPD-001'); assert.equal(row.name, '更新后的名称'); assert.equal(row.specification, '新规格')
  assert.equal(row.unit, '台'); assert.equal(row.type, 'FG'); assert.equal(row.sourceCategory, '新类别'); assert.equal(row.notes, '更新备注 & 特殊<字符>'); assert.equal(row.reorderLevel, 7.125)
  assert.equal(row.categoryPending, false); assert.equal(row.unitPending, false)
  assert.equal(row.location, '新库位 B-02'); assert.equal(row.rack, '新货架 S-08')
  assert.equal(itemSuppliersRepo.preferredFor(id), sup2.id)
  assert.deepEqual(balanceOf(id), beforeBalance)
  assert.deepEqual({ ...snapshotCounts(), batches: 0 }, { ...beforeCounts, batches: 0 })
  assert.equal(queryOne('SELECT COUNT(*) n FROM item_import_batches').n, 2)

  const clearFile = writeImport(join(dir, 'clear.xlsx'), [blankRow({ '物料编码': 'UPD-001', '物料名称': '', '规格型号': '', '单位': '', '物料类型': '', '原始商品类别': '', '备注': '', '补货预警数量': '', '供应商': '', '待分类状态': '', '待确认单位状态': '', '清空字段': '规格型号|原始商品类别|备注|补货预警数量|库位|货架' })])
  const clearPreview = itemImportService.preview(clearFile, 'upsert')
  assert.equal(clearPreview.counts.updateCount, 1)
  itemImportService.execute(clearPreview.token, dir)
  const cleared = itemsRepo.getPlain(id)
  assert.equal(cleared.specification, null); assert.equal(cleared.sourceCategory, null); assert.equal(cleared.notes, null); assert.equal(cleared.reorderLevel, 0)
  assert.equal(cleared.location, null); assert.equal(cleared.rack, null)
  assert.equal(cleared.name, '更新后的名称'); assert.equal(itemSuppliersRepo.preferredFor(id), sup2.id)
  assert.deepEqual(balanceOf(id), beforeBalance)

  const badClear = writeImport(join(dir, 'bad-clear.xlsx'), [blankRow({ '物料编码': 'UPD-001', '清空字段': '供应商' })])
  const badPreview = itemImportService.preview(badClear, 'upsert')
  assert.equal(badPreview.counts.errorCount, 1); assert.match(badPreview.rows[0].message, /不支持通过/)
  assert.throws(() => itemImportService.execute(badPreview.token, dir), /不允许执行整批导入/)
  assert.equal(itemSuppliersRepo.preferredFor(id), sup2.id)
}))

test('仅新增模式：已存在物料完全不被覆盖，不存在的新增', () => fixture((dir) => {
  const old = itemsRepo.create({ code: 'ONLY-001', name: '不可覆盖', unit: '个', type: 'RM', notes: '原备注', reorderLevel: 5, location: '原库位', rack: '原货架' }).item
  const file = writeImport(join(dir, 'only.xlsx'), [
    blankRow({ '物料编码': 'ONLY-001', '物料名称': '恶意覆盖', '单位': '台', '物料类型': '成品', '备注': '覆盖', '补货预警数量': '999', '库位': '恶意库位', '货架': '恶意货架' }),
    blankRow({ '物料编码': 'ONLY-002', '物料名称': '应新增', '单位': '个', '物料类型': '原材料' })
  ])
  const p = itemImportService.preview(file, 'create_only')
  assert.deepEqual(p.counts, { totalRows: 2, newCount: 1, updateCount: 0, unchangedCount: 1, skippedExistingCount: 1, errorCount: 0 })
  assert.equal(p.rows[0].action, 'skipped'); assert.equal(p.rows[1].action, 'create')
  const r = itemImportService.execute(p.token, dir)
  assert.equal(r.counts.newCount, 1); assert.equal(r.counts.updateCount, 0); assert.equal(r.counts.skippedExistingCount, 1)
  const now = itemsRepo.getPlain(old.id)
  assert.equal(now.name, '不可覆盖'); assert.equal(now.unit, '个'); assert.equal(now.notes, '原备注'); assert.equal(now.reorderLevel, 5)
  assert.equal(now.location, '原库位'); assert.equal(now.rack, '原货架')
  assert.ok(itemsRepo.byCode('ONLY-002'))
  const batch = queryOne('SELECT * FROM item_import_batches WHERE id=?', [r.batchId])
  assert.equal(batch.mode, 'create_only'); assert.equal(batch.skipped_existing_count, 1)
}))

test('错误行：空编码、文件内重复编码（大小写忽略）、非法单位、非法状态、未知供应商、非法表头', () => fixture((dir) => {
  const before = snapshotCounts()
  const file = writeImport(join(dir, 'errors.xlsx'), [
    blankRow({ '物料编码': '', '物料名称': '空编码' }),
    blankRow({ '物料编码': 'DUP-1', '物料名称': '重复一', '单位': '个', '物料类型': '原材料' }),
    blankRow({ '物料编码': ' dup-1 ', '物料名称': '重复二', '单位': '个', '物料类型': '原材料' }),
    blankRow({ '物料编码': 'BAD-UNIT', '物料名称': '坏单位', '单位': '光年', '物料类型': '原材料' }),
    blankRow({ '物料编码': 'BAD-TYPE', '物料名称': '坏类型', '单位': '个', '物料类型': '神秘类型' }),
    blankRow({ '物料编码': 'BAD-SUP', '物料名称': '未知供应商', '单位': '个', '物料类型': '原材料', '供应商': '不存在的供应商' }),
    blankRow({ '物料编码': 'BAD-TAG', '物料名称': '坏状态', '单位': '个', '物料类型': '原材料', '待分类状态': '也许' }),
    blankRow({ '物料编码': 'BAD-NUM', '物料名称': '坏阈值', '单位': '个', '物料类型': '原材料', '补货预警数量': '-1' }),
    blankRow({ '物料编码': 'GOOD-1', '物料名称': '有效行', '单位': '个', '物料类型': '原材料', '补货预警数量': '0.25' })
  ])
  const p = itemImportService.preview(file, 'upsert')
  assert.equal(p.counts.totalRows, 9); assert.equal(p.counts.errorCount, 8); assert.equal(p.counts.newCount, 1)
  const byCode = new Map(p.rows.map((r) => [r.code, r]))
  assert.match(byCode.get('（空）').message, /不能为空/)
  assert.match(byCode.get('DUP-1').message, /重复/)
  assert.match(byCode.get('dup-1').message, /重复/)
  assert.match(byCode.get('BAD-UNIT').message, /单位不合法/)
  assert.match(byCode.get('BAD-TYPE').message, /物料类型不合法/)
  assert.match(byCode.get('BAD-SUP').message, /供应商不存在/)
  assert.match(byCode.get('BAD-TAG').message, /待分类状态/)
  assert.match(byCode.get('BAD-NUM').message, /非负/)
  assert.equal(byCode.get('GOOD-1').action, 'create')
  assert.throws(() => itemImportService.execute(p.token, dir), /存在 8 行错误/)
  assert.deepEqual(snapshotCounts(), before)
  const report = itemImportService.errorReport(p.token)
  assert.ok(report.startsWith('\uFEFF'))
  assert.ok(report.includes('DUP-1') && report.includes('重复') && report.includes('BAD-UNIT') && report.includes('光年'))
  assert.ok(!report.includes('GOOD-1'))

  const badHeader = join(dir, 'bad-header.xlsx')
  writeImport(badHeader, [blankRow({ '物料编码': 'X1', '物料名称': 'X' })], { '物料名称': '错误列名' })
  assert.throws(() => itemImportService.preview(badHeader, 'upsert'), /表头不匹配/)
  writeFileSync(join(dir, 'not-xlsx.txt'), '这不是 Excel 工作簿')
  assert.throws(() => itemImportService.preview(join(dir, 'not-xlsx.txt'), 'upsert'), /不是支持|工作簿|无效|不足|不完整/)
  writeXlsx(join(dir, 'wrong-sheet.xlsx'), [{ name: '其他表', rows: [['x']] }])
  assert.throws(() => itemImportService.preview(join(dir, 'wrong-sheet.xlsx'), 'upsert'), /缺少工作表/)
}))

test('重复导入同一文件不重复；相同文件第二次全部记为无变化；更新为同一文件串行生效', () => fixture((dir) => {
  const created = itemsRepo.create({ code: 'REPEAT-1', name: '原名称', unit: '个', type: 'RM' }).item
  const file = writeImport(join(dir, 'repeat.xlsx'), [
    blankRow({ '物料编码': 'REPEAT-1', '物料名称': '改一次', '单位': '个', '物料类型': '原材料', '补货预警数量': '3.5' }),
    blankRow({ '物料编码': 'REPEAT-2', '物料名称': '新物料', '单位': '个', '物料类型': '原材料', '补货预警数量': '1.25' })
  ])
  const p1 = itemImportService.preview(file, 'upsert'); const r1 = itemImportService.execute(p1.token, dir)
  assert.equal(r1.counts.newCount, 1); assert.equal(r1.counts.updateCount, 1); assert.equal(queryOne('SELECT COUNT(*) n FROM items').n, 2)
  const updatedAt = itemsRepo.getPlain(created.id).updatedAt
  const p2 = itemImportService.preview(file, 'upsert')
  assert.equal(p2.counts.newCount, 0); assert.equal(p2.counts.updateCount, 0); assert.equal(p2.counts.unchangedCount, 2); assert.equal(p2.counts.errorCount, 0)
  const r2 = itemImportService.execute(p2.token, dir)
  assert.equal(r2.counts.newCount, 0); assert.equal(r2.counts.updateCount, 0); assert.equal(queryOne('SELECT COUNT(*) n FROM items').n, 2)
  assert.equal(itemsRepo.getPlain(created.id).updatedAt, updatedAt)
  assert.equal(queryOne('SELECT COUNT(*) n FROM item_import_batches').n, 2)
}))

test('数据库写入中途失败：物料、批次记录整体回滚；文件在预览后被改动会被拒绝', () => fixture((dir) => {
  const old = itemsRepo.create({ code: 'FAIL-OLD', name: '原值', unit: '个', type: 'RM' }).item
  const file = writeImport(join(dir, 'fail.xlsx'), [
    blankRow({ '物料编码': 'FAIL-NEW', '物料名称': '不应存在', '单位': '个', '物料类型': '原材料' }),
    blankRow({ '物料编码': 'FAIL-OLD', '物料名称': '将被触发器拒绝', '单位': '个', '物料类型': '原材料' })
  ])
  const p = itemImportService.preview(file, 'upsert')
  assert.equal(p.counts.newCount, 1); assert.equal(p.counts.updateCount, 1)
  // 通过数据库连接注入触发器，模拟处理到第二行时数据库写入失败。
  getDb().exec("CREATE TRIGGER fail_import_update BEFORE UPDATE ON items WHEN OLD.code = 'FAIL-OLD' BEGIN SELECT RAISE(ABORT,'injected import failure'); END")
  try {
    assert.throws(() => itemImportService.execute(p.token, dir), /injected import failure/)
  } finally {
    getDb().exec('DROP TRIGGER IF EXISTS fail_import_update')
  }
  assert.equal(itemsRepo.byCode('FAIL-NEW'), null)
  assert.equal(itemsRepo.getPlain(old.id).name, '原值')
  assert.equal(queryOne('SELECT COUNT(*) n FROM item_import_batches').n, 0)
  assert.ok(readdirSync(join(dir, 'backups')).some((f) => f.startsWith('stockflow-before-item-import-')), '失败前已自动备份')
  // 同一预览文件若内容被改动，必须重新选择，不能沿用旧校验结果。
  const other = writeImport(join(dir, 'fail.xlsx'), [blankRow({ '物料编码': 'CHANGED', '物料名称': '变了', '单位': '个', '物料类型': '原材料' })])
  assert.ok(other)
  assert.throws(() => itemImportService.execute(p.token, dir), /文件已在预览后发生变化/)
}))

test('兼容旧版 12 列模板：缺失库位/货架列时保留原库位和货架，新行位置为空', () => fixture((dir) => {
  const old = itemsRepo.create({ code: 'LEGACY-001', name: '旧模板物料', unit: '个', type: 'RM', location: '旧模板库位', rack: '旧模板货架' }).item
  const oldHeaders = [...ITEM_IMPORT_REQUIRED_HEADERS]
  const values = (patch) => oldHeaders.map((name) => patch[name] ?? '')
  const legacy = join(dir, '旧版模板.xlsx')
  writeXlsx(legacy, [
    { name: ITEM_IMPORT_SHEET, rows: [oldHeaders, values({ '物料编码': 'LEGACY-001', '物料名称': '旧模板改名', '单位': '个', '物料类型': '原材料' }), values({ '物料编码': 'LEGACY-NEW', '物料名称': '旧模板新增', '单位': '个', '物料类型': '原材料' })], header: true },
    { name: ITEM_IMPORT_HELP_SHEET, rows: [['旧版说明']] }
  ])
  const p = itemImportService.preview(legacy, 'upsert')
  assert.equal(p.counts.errorCount, 0); assert.equal(p.counts.updateCount, 1); assert.equal(p.counts.newCount, 1)
  assert.doesNotMatch(p.rows[0].message, /库位|货架/)
  itemImportService.execute(p.token, dir)
  const updated = itemsRepo.getPlain(old.id)
  assert.equal(updated.name, '旧模板改名'); assert.equal(updated.location, '旧模板库位'); assert.equal(updated.rack, '旧模板货架')
  const added = itemsRepo.byCode('LEGACY-NEW')
  assert.equal(added.location, null); assert.equal(added.rack, null)
}))
