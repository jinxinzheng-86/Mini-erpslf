import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { migrations } from '../src/main/db/schema.ts'
import { openDatabase, closeDatabase, query, queryOne } from '../src/main/db/connection.ts'

test('v5 to latest retains confirmed purchase and cost balance', () => {
  const dir = mkdtempSync(join(tmpdir(),'stockflow-v6-test-'))
  try {
    mkdirSync(join(dir,'data'))
    const db = new DatabaseSync(join(dir,'data','stockflow.db'))
    for (const migration of migrations.filter(m => m.version <= 5)) {
      migration.up(db)
      db.exec('PRAGMA user_version=' + migration.version)
    }
    db.exec("INSERT INTO items(id,code,name,type,opening_stock,reorder_level,created_at,updated_at) VALUES ('a','A','A','RM',0,0,1,1)")
    db.exec("INSERT INTO stock_moves(id,moved_at,direction,item_id,qty,reason,created_at,unit_cost_micros,amount_minor,cost_status) VALUES ('m',1,'in','a',2,'purchase',1,10000000,2000,'known')")
    db.exec("UPDATE item_cost_balances SET quantity_scaled=20000,value_minor=2000,cost_status='ready' WHERE item_id='a'")
    db.exec("INSERT INTO purchase_receipts(id,document_no,business_date,status,created_at) VALUES ('p','P',1,'draft',1)")
    db.exec("INSERT INTO purchase_receipt_lines(id,receipt_id,item_id,quantity_scaled,unit_cost_micros,amount_minor,move_id) VALUES ('l','p','a',20000,10000000,2000,'m')")
    db.exec("UPDATE purchase_receipts SET status='confirmed',confirmed_at=1 WHERE id='p'")
    const tables = ['items','stock_moves','item_cost_balances','purchase_receipts','purchase_receipt_lines','item_stock']
    const before = tables.map(t => db.prepare('SELECT * FROM '+t).all())
    db.close()
    openDatabase(dir)
    tables.forEach((t,i) => {
      const columns = before[i].length ? Object.keys(before[i][0]).join(',') : '*'
      assert.deepEqual(query('SELECT '+columns+' FROM '+t),before[i])
    })
    assert.equal(queryOne('PRAGMA user_version').user_version,10)
  } finally { closeDatabase(); rmSync(dir,{recursive:true,force:true}) }
})
