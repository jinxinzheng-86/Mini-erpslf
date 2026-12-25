import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase, closeDatabase, queryOne, run } from '../src/main/db/connection.ts'
import { purchaseService } from '../src/main/services/purchase.ts'
import { inventoryCostRepo } from '../src/main/db/inventory-cost.ts'

function fixture(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'stockflow-purchase-test-'))
  try {
    openDatabase(dir)
    run("INSERT INTO items(id,code,name,type,opening_stock,reorder_level,created_at,updated_at) VALUES ('a','A','A','RM',0,0,1,1),('b','B','B','RM',10,0,1,1)")
    fn()
  } finally { closeDatabase(); rmSync(dir, { recursive: true, force: true }) }
}
let sequence = 0
function draft(quantity, unitCost, itemId = 'a') {
  return purchaseService.createDraft({ documentNo: 'RK-' + (++sequence), businessDate: 1000,
    lines: [{ itemId, quantity, unitCost }] })
}
function balance(id = 'a') {
  return queryOne('SELECT quantity_scaled, value_minor, cost_status FROM item_cost_balances WHERE item_id=?', [id])
}
function stock(id = 'a') { return queryOne('SELECT current_stock FROM item_stock WHERE item_id=?', [id]).current_stock }
function countMoves() { return queryOne('SELECT COUNT(*) n FROM stock_moves').n }

test('first and subsequent purchases preserve snapshots and agree with quantity ledger', () => fixture(() => {
  const first = draft('10','100')
  purchaseService.confirm(first.id)
  assert.equal(stock(), 10)
  assert.equal(balance().value_minor, 100000)
  const second = draft('10','120')
  purchaseService.confirm(second.id)
  assert.equal(stock(), 20)
  assert.equal(balance().quantity_scaled, 200000)
  assert.equal(balance().value_minor, 220000)
  const line = queryOne('SELECT * FROM purchase_receipt_lines WHERE receipt_id=?', [second.id])
  assert.equal(line.before_value_minor, 100000)
  assert.equal(line.after_average_micros, 110000000)
  const original = queryOne('SELECT unit_cost_micros, amount_minor FROM stock_moves WHERE reference_no=?', [first.documentNo])
  assert.equal(original.unit_cost_micros, 100000000)
  assert.equal(original.amount_minor, 100000)
  assert.throws(() => run('UPDATE stock_moves SET amount_minor=0 WHERE reference_no=?', [first.documentNo]))
  assert.throws(() => run('UPDATE purchase_receipt_lines SET amount_minor=0 WHERE receipt_id=?', [first.id]))
}))

test('fractional quantity and price use exact half-up cents', () => fixture(() => {
  purchaseService.confirm(draft('1.005','1').id)
  assert.equal(balance().value_minor, 101)
  purchaseService.confirm(draft('0.125','1.234567').id)
  assert.equal(balance().value_minor, 116)
  assert.equal(balance().quantity_scaled, 11300)
  assert.throws(() => draft('0.00001','1'))
  assert.throws(() => draft('1','1.1234567'))
  assert.throws(() => draft('1','9007199254.740992'))
  assert.throws(() => draft('0','1'))
}))

test('unknown nonzero stock cannot be implicitly initialized', () => fixture(() => {
  const receipt = draft('10','100','b')
  assert.throws(() => purchaseService.confirm(receipt.id), /待初始化/)
  assert.equal(stock('b'), 10)
  assert.equal(countMoves(), 0)
  assert.equal(balance('b').cost_status, 'pending')
  assert.equal(queryOne('SELECT status FROM purchase_receipts WHERE id=?',[receipt.id]).status, 'draft')
  inventoryCostRepo.initialize({itemId:'b',quantity:'10',value:'800',basis:'verified'})
  purchaseService.confirm(receipt.id)
  assert.equal(stock('b'), 20)
  assert.equal(balance('b').value_minor, 180000)
}))

test('repeat confirmation is idempotent', () => fixture(() => {
  const receipt = draft('2','3')
  purchaseService.confirm(receipt.id)
  assert.equal(purchaseService.confirm(receipt.id).status, 'confirmed')
  assert.equal(countMoves(), 1)
  assert.equal(stock(), 2)
}))

test('failure at final status rolls back ledger, balances and snapshots', () => fixture(() => {
  const receipt = purchaseService.createDraft({documentNo:'ROLLBACK', businessDate:1,
    lines:[{itemId:'a',quantity:'2',unitCost:'5'}, {itemId:'b',quantity:'1',unitCost:'5'}]})
  inventoryCostRepo.initialize({itemId:'b',quantity:'10',value:'10',basis:'verified'})
  run("CREATE TRIGGER fail_confirm BEFORE UPDATE ON purchase_receipts BEGIN SELECT RAISE(ABORT,'injected'); END")
  assert.throws(() => purchaseService.confirm(receipt.id), /injected/)
  assert.equal(countMoves(), 0)
  assert.equal(stock(), 0)
  assert.equal(stock('b'), 10)
  assert.equal(balance().value_minor, 0)
  assert.equal(balance('b').value_minor, 1000)
  assert.equal(queryOne('SELECT COUNT(*) n FROM purchase_receipt_lines WHERE move_id IS NOT NULL').n, 0)
  assert.equal(queryOne('SELECT status FROM purchase_receipts WHERE id=?',[receipt.id]).status, 'draft')
}))

test('legacy movement invalidation blocks a later purchase', () => fixture(() => {
  purchaseService.confirm(draft('2','10').id)
  run("INSERT INTO stock_moves(id,moved_at,direction,item_id,qty,reason,created_at) VALUES ('legacy',1,'in','a',1,'production',1)")
  assert.equal(balance().cost_status, 'pending')
  const receipt = draft('1','20')
  assert.throws(() => purchaseService.confirm(receipt.id), /待初始化/)
  assert.equal(stock(), 3)
  assert.equal(countMoves(), 2)
}))
test('backdated purchase follows confirmation order and keeps prior snapshot', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stockflow-date-test-'))
  try {
    openDatabase(dir)
    run("INSERT INTO items(id,code,name,type,opening_stock,reorder_level,created_at,updated_at) VALUES ('a','A','A','RM',0,0,1,1)")
    const first = purchaseService.createDraft({documentNo:'1',businessDate:2000,lines:[{itemId:'a',quantity:'10',unitCost:'100'}]})
    purchaseService.confirm(first.id)
    const second = purchaseService.createDraft({documentNo:'2',businessDate:1000,lines:[{itemId:'a',quantity:'10',unitCost:'120'}]})
    purchaseService.confirm(second.id)
    assert.equal(queryOne("SELECT value_minor FROM item_cost_balances WHERE item_id='a'").value_minor, 220000)
    assert.equal(queryOne('SELECT after_average_micros FROM purchase_receipt_lines WHERE receipt_id=?',[first.id]).after_average_micros, 100000000)
    assert.equal(queryOne("SELECT amount_minor FROM stock_moves WHERE reference_no='1'").amount_minor, 100000)
  } finally { closeDatabase(); rmSync(dir, {recursive:true,force:true}) }
})
