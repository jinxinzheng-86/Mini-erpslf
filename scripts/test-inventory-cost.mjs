import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { migrations } from '../src/main/db/schema.ts'
import { openDatabase, closeDatabase, query, queryOne, run } from '../src/main/db/connection.ts'
import { parseScaled, divideHalfUp, averageCostMicros, allocateIssue, legacyQuantity, storedInteger } from '../src/main/lib/cost-math.ts'
import { inventoryCostRepo } from '../src/main/db/inventory-cost.ts'

function fixture(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'stockflow-cost-test-'))
  try { fn(dir) } finally { closeDatabase(); rmSync(dir, { recursive: true, force: true }) }
}

test('fixed-point precision and allocation', () => {
  assert.equal(parseScaled('12.3456', 4), 123456n)
  assert.equal(parseScaled('100.01', 2), 10001n)
  assert.throws(() => parseScaled('1.001', 2))
  assert.throws(() => parseScaled('-1', 2))
  assert.throws(() => storedInteger(9007199254740992n))
  assert.equal(divideHalfUp(5n, 2n), 3n)
  assert.equal(averageCostMicros(220000n, 200000n), 110000000n)
  assert.equal(allocateIssue(100n, 30000n, 10000n), 33n)
  assert.equal(allocateIssue(67n, 20000n, 20000n), 67n)
  assert.throws(() => allocateIssue(100n, 10000n, 10001n))
  assert.equal(legacyQuantity(0.1 + 0.2), 3000n)
  assert.throws(() => legacyQuantity(0.00001))
})

test('v3 migration preserves stock and historical rows; unknown includes production', () => fixture(dir => {
  const folder = join(dir, 'data')
  // Build a genuine v3 database without opening the application database.
  mkdirSync(folder)
  const db = new DatabaseSync(join(folder, 'stockflow.db'))
  db.exec('PRAGMA foreign_keys=OFF')
  for (const migration of migrations.filter(m => m.version <= 3)) {
    migration.up(db)
    db.exec('PRAGMA user_version=' + migration.version)
  }
  db.exec("INSERT INTO items(id,code,name,type,opening_stock,reorder_level,created_at,updated_at) VALUES ('a','A','A','RM',10,0,1,1),('b','B','B','FG',0,0,1,1),('c','C','C','RM',0,0,1,1),('d','D','D','RM',-1,0,1,1)")
  db.exec("INSERT INTO stock_moves(id,moved_at,direction,item_id,qty,reason,created_at) VALUES ('m1',1,'in','b',2,'production',1),('m2',2,'out','a',3,'issue',2)")
  db.exec("INSERT INTO orders(id,order_no,order_date,fg_item_id,qty_ordered,status,created_at,updated_at) VALUES ('o','O',1,'b',2,'planned',1,1)")
  db.exec("INSERT INTO plans(id,order_id,total_shortage,line_count,created_at) VALUES ('p','o',0,1,1)")
  db.exec("INSERT INTO plan_lines(id,plan_id,rm_item_id,qty_required,stock_available,shortage) VALUES ('l','p','a',1,7,0)")
  const tables = ['orders','plans','plan_lines','items']
  const preserved = Object.fromEntries(tables.map(t => [t, db.prepare('SELECT * FROM ' + t + ' ORDER BY id').all()]))
  const before = db.prepare('SELECT * FROM item_stock ORDER BY item_id').all()
  const moves = db.prepare('SELECT id,qty,reason FROM stock_moves ORDER BY id').all()
  db.close()
  openDatabase(dir)
  for (const t of tables) {
    const columns = preserved[t].length ? Object.keys(preserved[t][0]).join(',') : '*'
    assert.deepEqual(query('SELECT ' + columns + ' FROM ' + t + ' ORDER BY id'), preserved[t])
  }
  assert.deepEqual(query('SELECT * FROM item_stock ORDER BY item_id'), before)
  assert.deepEqual(query('SELECT id,qty,reason FROM stock_moves ORDER BY id'), moves)
  assert.deepEqual(inventoryCostRepo.classify().map(r => [r.code,r.status]),
    [['A','pending'],['B','pending'],['C','ready'],['D','negative']])
  assert.ok(query('SELECT cost_status FROM stock_moves').every(r => r.cost_status === 'unknown'))
  assert.equal(queryOne('PRAGMA user_version').user_version, 10)
}))

test('initialization is quantity-neutral, evidenced and immutable', () => fixture(dir => {
  openDatabase(dir)
  run("INSERT INTO items(id,code,name,type,opening_stock,reorder_level,created_at,updated_at) VALUES ('a','A','A','RM',10,0,1,1)")
  assert.throws(() => inventoryCostRepo.initialize({itemId:'a',quantity:'9',value:'100',basis:'count'}))
  assert.throws(() => inventoryCostRepo.initialize({itemId:'a',quantity:'10',value:'100',basis:''}))
  inventoryCostRepo.initialize({itemId:'a',quantity:'10',value:'1000.00',basis:'verified opening valuation'})
  assert.equal(queryOne('SELECT current_stock FROM item_stock WHERE item_id=?',['a']).current_stock, 10)
  assert.equal(queryOne('SELECT COUNT(*) AS n FROM stock_moves').n, 0)
  assert.equal(queryOne('SELECT value_minor FROM item_cost_balances WHERE item_id=?',['a']).value_minor, 100000)
  assert.throws(() => inventoryCostRepo.initialize({itemId:'a',quantity:'10',value:'900',basis:'again'}))
  assert.throws(() => run("UPDATE cost_initializations SET value_minor=0"))
  assert.throws(() => run("DELETE FROM cost_initializations"))
  run("INSERT INTO stock_moves(id,moved_at,direction,item_id,qty,reason,created_at) VALUES ('m',1,'in','a',1,'production',1)")
  assert.equal(queryOne('SELECT cost_status FROM item_cost_balances WHERE item_id=?',['a']).cost_status, 'pending')
  assert.equal(queryOne('SELECT COUNT(*) AS n FROM cost_initializations').n, 1)
}))


test('initialization rollback and invalid legacy balances', () => fixture(dir => {
  openDatabase(dir)
  run("INSERT INTO items(id,code,name,type,opening_stock,reorder_level,created_at,updated_at) VALUES ('a','A','A','FG',3,0,1,1),('b','B','B','RM',-1,0,1,1),('c','C','C','RM',0.00001,0,1,1)")
  assert.deepEqual(inventoryCostRepo.classify().map(r => r.status), ['pending','negative','unsupported'])
  assert.throws(() => inventoryCostRepo.initialize({itemId:'b',quantity:'0',value:'0',basis:'check'}))
  assert.throws(() => inventoryCostRepo.initialize({itemId:'c',quantity:'0',value:'0',basis:'check'}))
  run("CREATE TRIGGER fail_balance BEFORE UPDATE ON item_cost_balances BEGIN SELECT RAISE(ABORT,'test failure'); END")
  assert.throws(() => inventoryCostRepo.initialize({itemId:'a',quantity:'3',value:'30',basis:'verified'}))
  assert.equal(queryOne('SELECT COUNT(*) AS n FROM cost_initializations').n, 0)
  assert.equal(inventoryCostRepo.summary('a').status, 'pending')
  assert.equal(queryOne("SELECT current_stock FROM item_stock WHERE item_id='a'").current_stock, 3)
}))

test('legacy edits invalidate balances without erasing initialization history', () => fixture(dir => {
  openDatabase(dir)
  run("INSERT INTO items(id,code,name,type,opening_stock,reorder_level,created_at,updated_at) VALUES ('a','A','A','RM',2,0,1,1)")
  inventoryCostRepo.initialize({itemId:'a',quantity:'2',value:'20',basis:'document 1'})
  run("UPDATE items SET opening_stock=3 WHERE id='a'")
  assert.equal(inventoryCostRepo.summary('a').status, 'pending')
  inventoryCostRepo.initialize({itemId:'a',quantity:'3',value:'30',basis:'corrected count and valuation'})
  assert.equal(queryOne('SELECT COUNT(*) AS n FROM cost_initializations').n, 2)
}))
