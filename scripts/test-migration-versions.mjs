import { test } from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { migrations } from '../src/main/db/schema.ts'
import { openDatabase, closeDatabase, query, queryOne } from '../src/main/db/connection.ts'

function fixture(version) {
  const root = mkdtempSync(join(tmpdir(), 'stockflow-upgrade-'))
  mkdirSync(join(root, 'data'))
  const db = new DatabaseSync(join(root, 'data', 'stockflow.db'))
  db.exec('PRAGMA foreign_keys=OFF')
  for (const migration of migrations.filter(m => m.version <= version)) {
    migration.up(db)
    db.exec('PRAGMA user_version=' + migration.version)
  }
  db.exec(`
    INSERT INTO items(id,code,name,type,opening_stock,reorder_level,created_at,updated_at)
      VALUES ('a','A','Material','RM',10,0,1,1),('b','B','Product','FG',0,0,1,1);
    INSERT INTO orders(id,order_no,order_date,fg_item_id,qty_ordered,status,created_at,updated_at)
      VALUES ('o','O',1,'b',2,'planned',1,1);
    INSERT INTO stock_moves(id,moved_at,direction,item_id,qty,reason,order_id,created_at)
      VALUES ('m',1,'out','a',3,'issue','o',1);
  `)
  return { root, db }
}

const preserved = {
  items: 'id,code,name,type,opening_stock,reorder_level,created_at,updated_at',
  orders: 'id,order_no,order_date,fg_item_id,qty_ordered,status,created_at,updated_at',
  stock_moves: 'id,moved_at,direction,item_id,qty,reason,order_id,created_at',
  item_stock: 'item_id,current_stock'
}

for (let version = 1; version <= 9; version++) {
  test('v' + version + ' backup upgrades to v10 and reopens without changes', () => {
    const { root, db } = fixture(version)
    try {
      const before = Object.fromEntries(Object.entries(preserved).map(([table, columns]) =>
        [table, db.prepare('SELECT ' + columns + ' FROM ' + table + ' ORDER BY 1').all()]))
      db.close()
      // Upgrade a copy; the original historical fixture remains available for comparison.
      const copy = join(root, 'copy')
      mkdirSync(join(copy, 'data'), { recursive: true })
      copyFileSync(join(root, 'data', 'stockflow.db'), join(copy, 'data', 'stockflow.db'))
      for (let attempt = 0; attempt < 2; attempt++) {
        openDatabase(copy)
        assert.equal(queryOne('PRAGMA user_version').user_version, 10)
        for (const [table, columns] of Object.entries(preserved)) {
          assert.deepEqual(query('SELECT ' + columns + ' FROM ' + table + ' ORDER BY 1'), before[table])
        }
        assert.equal(queryOne("SELECT cost_status FROM item_cost_balances WHERE item_id='a'").cost_status, 'pending')
        assert.equal(queryOne("SELECT cost_status FROM item_cost_balances WHERE item_id='b'").cost_status, 'ready')
        assert.equal(query('PRAGMA foreign_key_check').length, 0)
        closeDatabase()
      }
    } finally { closeDatabase(); rmSync(root, { recursive: true, force: true }) }
  })
}

test('failed v5 migration rolls back DDL and version, then can be retried', () => {
  const { root, db } = fixture(4)
  try {
    db.exec('CREATE TABLE purchase_receipt_lines (injected_failure INTEGER)')
    db.close()
    assert.throws(() => openDatabase(root), /Migration v5/)
    closeDatabase()
    const check = new DatabaseSync(join(root, 'data', 'stockflow.db'))
    assert.equal(check.prepare('PRAGMA user_version').get().user_version, 4)
    assert.equal(check.prepare("SELECT count(*) n FROM sqlite_master WHERE name='purchase_receipts'").get().n, 0)
    assert.equal(check.prepare('SELECT count(*) n FROM stock_moves').get().n, 1)
    check.exec('DROP TABLE purchase_receipt_lines')
    check.close()
    openDatabase(root)
    assert.equal(queryOne('PRAGMA user_version').user_version, 10)
  } finally { closeDatabase(); rmSync(root, { recursive: true, force: true }) }
})

test('fresh database initializes to v10 and reopens', () => {
  const root = mkdtempSync(join(tmpdir(), 'stockflow-fresh-'))
  try {
    openDatabase(root)
    assert.equal(queryOne('PRAGMA user_version').user_version, 10)
    assert.equal(query('PRAGMA foreign_key_check').length, 0)
    closeDatabase()
    openDatabase(root)
    assert.equal(queryOne('PRAGMA user_version').user_version, 10)
  } finally { closeDatabase(); rmSync(root, { recursive: true, force: true }) }
})
