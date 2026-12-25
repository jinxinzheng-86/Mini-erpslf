import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase, closeDatabase, run, queryOne, getDbPath } from '../src/main/db/connection.ts'
import { createBackup, validateBackup, stageRestore, applyPendingRestore } from '../src/main/services/backup.ts'

test('consistent snapshot restores original data and rejects invalid files', () => {
  const root = mkdtempSync(join(tmpdir(), 'stockflow-backup-test-'))
  try {
    openDatabase(root)
    run("INSERT INTO items(id,code,name,type,opening_stock,reorder_level,created_at,updated_at) VALUES ('a','A','A','RM',3,0,1,1)")
    const snapshot = createBackup(root, 'test')
    assert.ok(snapshot)
    validateBackup(snapshot.path)
    run("UPDATE items SET name='Changed' WHERE id='a'")
    const invalid = join(root, 'invalid.db')
    writeFileSync(invalid, 'not a database')
    assert.equal(stageRestore(invalid).ok, false)
    assert.equal(stageRestore(snapshot.path).ok, true)
    const live = getDbPath()
    closeDatabase()
    assert.equal(applyPendingRestore(live), true)
    openDatabase(root)
    assert.equal(queryOne("SELECT name FROM items WHERE id='a'").name, 'A')
    assert.equal(queryOne('PRAGMA integrity_check').integrity_check, 'ok')
  } finally { closeDatabase(); rmSync(root, { recursive: true, force: true }) }
})
