import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase, closeDatabase, queryOne, run } from '../src/main/db/connection.ts'
import { purchaseService } from '../src/main/services/purchase.ts'
import { issueService } from '../src/main/services/issues.ts'
import { inventoryCostRepo } from '../src/main/db/inventory-cost.ts'
import { movesRepo } from '../src/main/db/moves.ts'

let serial = 0
function fixture(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'stockflow-issue-test-'))
  try {
    openDatabase(dir)
    run("INSERT INTO items(id,code,name,type,opening_stock,reorder_level,created_at,updated_at) VALUES ('a','A','A','RM',0,0,1,1),('b','B','B','RM',10,0,1,1)")
    fn()
  } finally { closeDatabase(); rmSync(dir, {recursive:true,force:true}) }
}
function buy(q, price, date = 1000) {
  const d = purchaseService.createDraft({documentNo:'P'+(++serial),businessDate:date,
    lines:[{itemId:'a',quantity:q,unitCost:price}]})
  purchaseService.confirm(d.id)
  return d
}
function draft(q, item = 'a', date = 1000) {
  return issueService.createDraft({documentNo:'I'+(++serial),businessDate:date,reason:'sale',
    lines:[{itemId:item,quantity:q}]})
}
function issue(q, date = 1000) {
  const d = draft(q,'a',date)
  issueService.confirm(d.id)
  return queryOne('SELECT * FROM issue_document_lines WHERE document_id=?',[d.id])
}
function checkBalance(qty, value) {
  const row = queryOne("SELECT quantity_scaled,value_minor,cost_status FROM item_cost_balances WHERE item_id='a'")
  assert.equal(row.cost_status,'ready')
  assert.equal(row.quantity_scaled,qty)
  assert.equal(row.value_minor,value)
  const stock = queryOne("SELECT current_stock FROM item_stock WHERE item_id='a'").current_stock
  assert.ok(Math.abs(stock * 10000 - qty) < 0.00001)
}
test('full acceptance sequence and immutable historical issue', () => fixture(() => {
  buy('10','100'); checkBalance(100000,100000)
  assert.equal(inventoryCostRepo.summary('a').averageCostMicros,100000000)
  buy('10','120'); checkBalance(200000,220000)
  assert.equal(inventoryCostRepo.summary('a').averageCostMicros,110000000)
  const line = issue('5'); checkBalance(150000,165000)
  assert.equal(inventoryCostRepo.summary('a').averageCostMicros,110000000)
  assert.equal(line.amount_minor,55000)
  buy('10','150'); checkBalance(250000,315000)
  assert.equal(inventoryCostRepo.summary('a').averageCostMicros,126000000)
  assert.equal(queryOne('SELECT amount_minor FROM stock_moves WHERE id=?',[line.move_id]).amount_minor,55000)
  assert.equal(queryOne('SELECT after_average_micros FROM issue_document_lines WHERE id=?',[line.id]).after_average_micros,110000000)
  assert.throws(() => run('UPDATE stock_moves SET amount_minor=0 WHERE id=?',[line.move_id]))
  assert.throws(() => run('UPDATE issue_document_lines SET amount_minor=0 WHERE id=?',[line.id]))
}))
test('partial issues allocate cents from balance and final issue clears remainder', () => fixture(() => {
  buy('3','0.333333')
  const amounts = [issue('1').amount_minor, issue('1').amount_minor, issue('1').amount_minor]
  assert.deepEqual(amounts,[33,34,33])
  assert.equal(amounts.reduce((a,b)=>a+b,0),100)
  checkBalance(0,0)
  assert.equal(inventoryCostRepo.summary('a').averageCostMicros,null)
}))
test('insufficient, pending and duplicate confirmation', () => fixture(() => {
  const pending = draft('1','b')
  assert.throws(() => issueService.confirm(pending.id), /待初始化/)
  buy('2','10')
  const tooMuch = draft('3')
  assert.throws(() => issueService.confirm(tooMuch.id), /库存不足/)
  checkBalance(20000,2000)
  const d = draft('1')
  issueService.confirm(d.id); issueService.confirm(d.id)
  checkBalance(10000,1000)
  assert.equal(queryOne('SELECT COUNT(*) n FROM issue_document_lines WHERE document_id=? AND move_id IS NOT NULL',[d.id]).n,1)
}))
test('failure rolls back every line, movement and balance', () => fixture(() => {
  buy('4','10')
  inventoryCostRepo.initialize({itemId:'b',quantity:'10',value:'100',basis:'Test fixture'})
  const d = issueService.createDraft({documentNo:'FAIL',businessDate:1,reason:'sale',
    lines:[{itemId:'a',quantity:'2'},{itemId:'b',quantity:'2'}]})
  run("CREATE TRIGGER fail_issue BEFORE UPDATE ON issue_documents BEGIN SELECT RAISE(ABORT,'injected'); END")
  assert.throws(() => issueService.confirm(d.id), /injected/)
  checkBalance(40000,4000)
  assert.equal(queryOne("SELECT quantity_scaled FROM item_cost_balances WHERE item_id='b'").quantity_scaled,100000)
  assert.equal(queryOne('SELECT COUNT(*) n FROM issue_document_lines WHERE move_id IS NOT NULL').n,0)
  assert.equal(queryOne('SELECT status FROM issue_documents WHERE id=?',[d.id]).status,'draft')
}))
test('reversal preserves original cost and cannot be duplicated or reversed again', () => fixture(() => {
  buy('10','100')
  const line = issue('5')
  buy('10','150', 500)
  const reversal = issueService.reverse(line.move_id,'correction')
  checkBalance(200000,250000)
  assert.equal(issueService.reverse(line.move_id,'retry').id,reversal.id)
  checkBalance(200000,250000)
  assert.equal(queryOne('SELECT amount_minor FROM stock_moves WHERE id=?',[reversal.id]).amount_minor,50000)
  assert.equal(queryOne('SELECT reversal_of_id FROM stock_moves WHERE id=?',[reversal.id]).reversal_of_id,line.move_id)
  assert.ok(movesRepo.get(line.move_id).reversedAt != null)
  assert.ok(movesRepo.list().items.find(m => m.id === line.move_id).reversedAt != null)
  assert.throws(() => issueService.reverse(reversal.id,'again'))
}))
test('purchase reversal rejects insufficient quantity or value without changes', () => fixture(() => {
  const p = buy('10','100')
  const move = queryOne('SELECT move_id FROM purchase_receipt_lines WHERE receipt_id=?',[p.id]).move_id
  issue('8')
  assert.throws(() => issueService.reverse(move,'correction'), /库存不足/)
  checkBalance(20000,20000)
  assert.equal(queryOne('SELECT COUNT(*) n FROM inventory_reversals').n,0)
}))
test('backdated issue uses confirmation balance, not historical date', () => fixture(() => {
  buy('10','100',2000); buy('10','120',3000)
  assert.equal(issue('5',1000).amount_minor,55000)
  checkBalance(150000,165000)
}))
test('legacy change invalidates balance and blocks issue', () => fixture(() => {
  buy('2','10')
  run("INSERT INTO stock_moves(id,moved_at,direction,item_id,qty,reason,created_at) VALUES ('legacy',1,'in','a',1,'production',1)")
  assert.throws(() => issueService.confirm(draft('1').id), /待初始化/)
}))

test('reversal rejects insufficient value and rolls back on failure', () => fixture(() => {
  const p = buy('10','100')
  const original = queryOne('SELECT move_id FROM purchase_receipt_lines WHERE receipt_id=?',[p.id]).move_id
  buy('10','1')
  issue('10')
  assert.throws(() => issueService.reverse(original,'correction'), /成本余额异常/)
  checkBalance(100000,50500)
  assert.equal(queryOne('SELECT COUNT(*) n FROM inventory_reversals').n,0)
  const line = issue('1')
  run("CREATE TRIGGER fail_reversal BEFORE INSERT ON inventory_reversals BEGIN SELECT RAISE(ABORT,'injected'); END")
  assert.throws(() => issueService.reverse(line.move_id,'correction'), /injected/)
  checkBalance(90000,45450)
  assert.equal(queryOne('SELECT COUNT(*) n FROM stock_moves WHERE reversal_of_id IS NOT NULL').n,0)
}))
