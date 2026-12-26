import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase, closeDatabase, queryOne, run } from '../src/main/db/connection.ts'
import { stockInitializationService as init } from '../src/main/services/stock-initialization.ts'
import { purchaseService } from '../src/main/services/purchase.ts'
import { issueService } from '../src/main/services/issues.ts'
import { itemsRepo } from '../src/main/db/items.ts'

function crc32(b) {
  let crc = -1
  for (const byte of b) {
    crc ^= byte
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
  }
  return (crc ^ -1) >>> 0
}
function zip(files) {
  const locals = [], directory = []
  let offset = 0
  for (const [name, text] of Object.entries(files)) {
    const n = Buffer.from(name), b = Buffer.from(text), crc = crc32(b)
    const h = Buffer.alloc(30)
    h.writeUInt32LE(0x04034b50); h.writeUInt16LE(20, 4); h.writeUInt32LE(crc, 14)
    h.writeUInt32LE(b.length, 18); h.writeUInt32LE(b.length, 22); h.writeUInt16LE(n.length, 26)
    const d = Buffer.alloc(46)
    d.writeUInt32LE(0x02014b50); d.writeUInt16LE(20, 4); d.writeUInt16LE(20, 6)
    d.writeUInt32LE(crc, 16); d.writeUInt32LE(b.length, 20); d.writeUInt32LE(b.length, 24)
    d.writeUInt16LE(n.length, 28); d.writeUInt32LE(offset, 42)
    locals.push(h, n, b); directory.push(d, n); offset += h.length + n.length + b.length
  }
  const dir = Buffer.concat(directory), end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(Object.keys(files).length, 8)
  end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, dir, end])
}
function sheet(rows) {
  return '<worksheet><sheetData>' + rows.map((row, i) => '<row r="' + (i + 1) + '">' +
    row.map((v, j) => '<c r="' + String.fromCharCode(65 + j) + (i + 1) +
      '" t="inlineStr"><is><t>' + v + '</t></is></c>').join('') + '</row>').join('') + '</sheetData></worksheet>'
}
function workbook(file) {
  writeFileSync(file, zip({
    'xl/workbook.xml': '<workbook><sheets><sheet name="物料档案" r:id="r1"/><sheet name="期初库存汇总" r:id="r2"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Target="worksheets/sheet2.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': sheet([
      ['商品编号','商品名称','原商品类别','规格型号','商品备注','基本单位','StockFlow 类型候选','sheet1 原行号'],
      ['A','甲','原材','S','备注','个','RM','5'], ['B','乙','辅材','','','个','待确认','6'],
      ['C','丙','原材','','','个','RM','7']]),
    'xl/worksheets/sheet2.xml': sheet([
      ['商品编号','商品名称','基本单位','系统库存','盘点库存','盘点减系统','原单位成本','候选期初金额'],
      ['A','甲','个','10','10','0','100','1000'], ['B','乙','个','2','2','0','0',''],
      ['C','丙','个','0','0','0','0','0']])
  }))
}
function fixture(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'stockflow-init-test-'))
  const file = join(dir, 'adapt.xlsx')
  try { workbook(file); openDatabase(dir); fn(dir, file) }
  finally { closeDatabase(); rmSync(dir, { recursive: true, force: true }) }
}
function edits(p) {
  return p.rows.map(r => ({ code: r.code, type: r.type, unit: r.unit || '个',
    adjustment: '0', amountOverride: null, basis: '' }))
}
const count = table => queryOne('SELECT COUNT(*) n FROM ' + table).n

test('adjustment, pending cost, backup and duplicate prevention', () => fixture((dir, file) => {
  const p = init.preview(file), e = edits(p)
  e[1].type = null
  e[0].adjustment = '2'
  const review = init.review(p.token, e)
  assert.deepEqual(review.errors, [])
  assert.equal(review.quantityScaled, '140000')
  assert.equal(review.amountMinor, '120000')
  assert.equal(review.pendingCount, 1)
  assert.throws(() => init.execute(p.token, e, false, dir), /未知成本/)
  const result = init.execute(p.token, e, true, dir)
  assert.ok(existsSync(result.backupPath))
  const report = init.report(result.batchId)
  assert.ok(report.includes('待初始化'))
  assert.ok(report.includes('2026-01-04'))
  assert.equal(count('items'), 3)
  assert.equal(count('stock_initialization_lines'), 3)
  assert.equal(queryOne("SELECT cost_status FROM item_cost_balances b JOIN items i ON i.id=b.item_id WHERE i.code='B'").cost_status, 'pending')
  assert.equal(queryOne("SELECT category_pending FROM items WHERE code='B'").category_pending, 1)
  assert.equal(itemsRepo.classifyPending('辅材', 'CONSUMABLE'), 1)
  assert.equal(queryOne("SELECT category_pending FROM items WHERE code='B'").category_pending, 0)
  assert.equal(queryOne("SELECT final_scaled FROM stock_initialization_lines l JOIN items i ON i.id=l.item_id WHERE i.code='A'").final_scaled, 120000)
  const again = init.preview(file)
  assert.ok(again.problems.length)
  assert.throws(() => init.execute(again.token, edits(again), true, dir), /已有业务记录|编码已存在/)
}))
test('mid-batch failure rolls back all inventory and batch records', () => fixture((dir, file) => {
  const p = init.preview(file)
  run("CREATE TRIGGER fail_line BEFORE INSERT ON stock_initialization_lines WHEN NEW.source_row=6 BEGIN SELECT RAISE(ABORT,'injected'); END")
  assert.throws(() => init.execute(p.token, edits(p), true, dir), /injected/)
  assert.equal(count('items'), 0)
  assert.equal(count('cost_initializations'), 0)
  assert.equal(count('stock_initialization_batches'), 0)
  assert.equal(count('stock_initialization_lines'), 0)
}))
test('unresolved types remain pending and existing business blocks the whole batch', () => fixture((dir, file) => {
  const p = init.preview(file), e = edits(p)
  e[1].type = null
  assert.deepEqual(init.review(p.token, e).errors, [])
  run("INSERT INTO items(id,code,name,type,opening_stock,created_at,updated_at) VALUES ('x','X','X','RM',1,1,1)")
  assert.throws(() => init.execute(p.token, edits(p), true, dir), /已有期初库存/)
}))
test('manual amount needs evidence and quantities cannot be negative', () => fixture((dir, file) => {
  const p = init.preview(file), e = edits(p)
  e[1].amountOverride = '50'
  assert.ok(init.review(p.token, e).errors.length)
  e[1].basis = '核实凭证'; e[0].adjustment = '-11'
  assert.ok(init.review(p.token, e).errors.length)
  e[0].adjustment = '-1'
  assert.equal(init.review(p.token, e).pendingCount, 0)
}))
test('existing codes and changed source files block execution', () => fixture((dir, file) => {
  const p = init.preview(file), e = edits(p)
  run("INSERT INTO items(id,code,name,type,opening_stock,created_at,updated_at) VALUES ('x','a','已有','RM',0,1,1)")
  assert.throws(() => init.execute(p.token, e, true, dir), /编码已存在/)
  writeFileSync(file, 'changed')
  assert.throws(() => init.execute(p.token, e, true, dir), /工作簿已变化/)
  assert.equal(count('items'), 1)
  assert.equal(count('stock_initialization_batches'), 0)
}))
test('purchases and issues use initialized balances', () => fixture((dir, file) => {
  const p = init.preview(file); init.execute(p.token, edits(p), true, dir)
  const id = queryOne("SELECT id FROM items WHERE code='A'").id
  const purchase = purchaseService.createDraft({ documentNo: 'P1', businessDate: 1,
    lines: [{ itemId: id, quantity: '10', unitCost: '120' }] })
  purchaseService.confirm(purchase.id)
  const issue = issueService.createDraft({ documentNo: 'I1', businessDate: 1, reason: 'sale',
    lines: [{ itemId: id, quantity: '5' }] })
  issueService.confirm(issue.id)
  const b = queryOne('SELECT quantity_scaled, value_minor FROM item_cost_balances WHERE item_id=?', [id])
  assert.equal(b.quantity_scaled, 150000); assert.equal(b.value_minor, 165000)
}))
test('actual 1152-item adaptation workbook', { skip: !process.env.STOCKFLOW_INIT_WORKBOOK }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'stockflow-full-init-'))
  try {
    openDatabase(dir)
    const p = init.preview(process.env.STOCKFLOW_INIT_WORKBOOK)
    assert.equal(p.rows.length, 1152)
    const e = edits(p), review = init.review(p.token, e)
    assert.deepEqual(review.errors, [])
    assert.equal(review.quantityScaled, '45527500')
    assert.equal(review.amountMinor, '18782378')
    assert.equal(review.pendingCount, 1)
    assert.ok(review.warnings.some(x => x.startsWith('9180627')))
    init.execute(p.token, e, true, dir)
    assert.equal(count('items'), 1152)
    assert.equal(count('stock_initialization_lines'), 1152)
    assert.equal(queryOne("SELECT cost_status FROM item_cost_balances b JOIN items i ON i.id=b.item_id WHERE i.code='9180627'").cost_status, 'pending')
  } finally { closeDatabase(); rmSync(dir, { recursive: true, force: true }) }
})
