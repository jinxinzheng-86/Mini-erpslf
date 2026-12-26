import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { getDb, getDbPath } from '../db/connection'
import { settingsRepo } from '../db/settings'
import { LATEST_VERSION } from '../db/schema'
import { log, errText } from '../lib/log'

export interface BackupInfo {
  path: string
  createdAt: number
  sizeBytes: number
}

function backupDir(userDataPath: string): string {
  const dir = join(userDataPath, 'backups')
  mkdirSync(dir, { recursive: true })
  return dir
}

/**
 * Uses SQLite's own VACUUM INTO so the snapshot is consistent even while the scheduler
 * is writing; a plain file copy of a WAL database can capture a torn state.
 */
export function createBackup(userDataPath: string, label = 'auto', prune = true): BackupInfo | null {
  try {
    const dir = backupDir(userDataPath)
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const target = join(dir, `stockflow-${label}-${stamp}.db`)
    getDb().exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`)
    const info = { path: target, createdAt: Date.now(), sizeBytes: statSync(target).size }
    log.info('backup', `wrote ${target} (${Math.round(info.sizeBytes / 1024)} KB)`)
    if (prune) pruneBackups(userDataPath)
    return info
  } catch (err) {
    log.error('backup', 'backup failed', err)
    return null
  }
}

export function listBackups(userDataPath: string): BackupInfo[] {
  const dir = backupDir(userDataPath)
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((f) => f.endsWith('.db'))
    .map((f) => {
      const full = join(dir, f)
      const stat = statSync(full)
      return { path: full, createdAt: stat.mtimeMs, sizeBytes: stat.size }
    })
    .sort((a, b) => b.createdAt - a.createdAt)
}

/** Snapshots kept regardless of age, so a long absence can never leave you with none. */
const ALWAYS_KEEP = 3

export function pruneBackups(userDataPath: string): number {
  const { backupRetentionDays } = settingsRepo.getAll()
  if (backupRetentionDays <= 0) return 0
  const cutoff = Date.now() - backupRetentionDays * 86_400_000
  // listBackups() is newest-first, so the floor is simply the first ALWAYS_KEEP entries.
  // Without it, opening the app after a gap longer than the retention window deletes
  // every snapshot the user had.
  const candidates = listBackups(userDataPath).slice(ALWAYS_KEEP)
  let removed = 0
  for (const backup of candidates) {
    if (backup.createdAt >= cutoff) continue
    try {
      rmSync(backup.path, { force: true })
      removed++
    } catch (err) {
      log.warn('backup', `could not prune ${backup.path}: ${errText(err)}`)
    }
  }
  return removed
}

/** Check a standalone snapshot without opening or modifying the current database. */
export function validateBackup(path: string): void {
  const snapshot = new DatabaseSync(path, { readOnly: true })
  try {
    const check = snapshot.prepare('PRAGMA integrity_check').all()
    const version = Number(snapshot.prepare('PRAGMA user_version').get()?.user_version ?? 0)
    const tables = snapshot.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('items','stock_moves','orders')").all()
    if (check.length !== 1 || check[0]?.integrity_check !== 'ok' || version < 1 || version > LATEST_VERSION || tables.length !== 3) {
      throw new Error('备份文件无效或数据库版本不受支持')
    }
    if (snapshot.prepare('PRAGMA foreign_key_check').all().length) throw new Error('备份文件存在关联数据异常')
  } finally {
    snapshot.close()
  }
}

/** Stage a validated snapshot; the app must restart afterwards. */
export function stageRestore(backupPath: string): { ok: boolean; error?: string } {
  if (!existsSync(backupPath)) return { ok: false, error: '备份文件不存在' }
  try {
    validateBackup(backupPath)
    const live = getDbPath()
    const staged = `${live}.restore-new`
    copyFileSync(backupPath, staged)
    validateBackup(staged)
    renameSync(staged, `${live}.restore`)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

/** Applied at startup, before the database is opened. */
export function applyPendingRestore(dbPath: string): boolean {
  const staged = `${dbPath}.restore`
  if (!existsSync(staged)) return false
  try {
    validateBackup(staged)
    const replacement = `${dbPath}.replacement`
    copyFileSync(staged, replacement)
    validateBackup(replacement)
    // Keep the previous database for recovery if replacement fails.
    const previous = `${dbPath}.before-restore-${Date.now()}`
    if (existsSync(dbPath)) {
      const current = new DatabaseSync(dbPath)
      try {
        const checkpoint = current.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()
        if (Number(checkpoint?.busy ?? 0) !== 0) throw new Error('当前数据库正在使用，无法安全恢复')
      } finally { current.close() }
      copyFileSync(dbPath, previous)
    }
    for (const suffix of ['-wal', '-shm']) {
      const sidecar = `${dbPath}${suffix}`
      if (existsSync(sidecar)) rmSync(sidecar, { force: true })
    }
    renameSync(replacement, dbPath)
    rmSync(staged, { force: true })
    log.info('backup', 'restored database from staged backup')
    return true
  } catch (err) {
    log.error('backup', 'restore failed', err)
    return false
  }
}
