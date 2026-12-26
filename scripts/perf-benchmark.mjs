// 可重复的库存查询/提交性能基准。仅在系统临时目录创建数据库。
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { openDatabase, closeDatabase, getDb, queryOne } from '../src/main/db/connection.ts'
import { itemsRepo } from '../src/main/db/items.ts'
import { movesRepo } from '../src/main/db/moves.ts'
import { statsRepo } from '../src/main/db/stats.ts'
import { purchaseService } from '../src/main/services/purchase.ts'
import { issueService } from '../src/main/services/issues.ts'
import { seedSynthetic } from './perf-fixture.mjs'

const args = process.argv.slice(2)
const outAt = args.indexOf('--out')
const outFile = outAt >= 0 ? args[outAt + 1] : null
let serial = 0

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const median = sorted[Math.floor(sorted.length / 2)]
  return {
    runs: values.length,
    medianMs: +median.toFixed(2),
    minMs: +sorted[0].toFixed(2),
    maxMs: +sorted[sorted.length - 1].toFixed(2),
    samplesMs: values.map(v => +v.toFixed(2))
  }
}

function bench(fn, runs = 7, warmups = 2) {
  for (let i = 0; i < warmups; i++) fn()
  const values = []
  for (let i = 0; i < runs; i++) {
    const started = performance.now()
    fn()
    values.push(performance.now() - started)
  }
  return stats(values)
}

function seedOneItem() {
  const db = getDb()
  const now = Date.now()
  db.prepare(`INSERT INTO items (id, code, name, unit, type, opening_stock, reorder_level, search_blob, created_at, updated_at)
    VALUES ('bench-write-item', 'BENCH-WRITE', '基准写入物料', '个', 'RM', 0, 0, 'bench-write 基准写入物料', ?, ?)`).run(now, now)
}

function measure(label, { items, movesPerItem }) {
  const dir = mkdtempSync(join(tmpdir(), 'stockflow-perf-'))
  try {
    if (items > 0) seedSynthetic(dir, { items, movesPerItem })
    openDatabase(dir)
    const meta = {
      label,
      items: queryOne('SELECT COUNT(*) n FROM items').n,
      moves: queryOne('SELECT COUNT(*) n FROM stock_moves').n,
      revision: 'baseline-before-phase2-optimization'
    }
    const read = {
      overview_new: bench(() => statsRepo.overview()),
      dashboard: bench(() => statsRepo.dashboard()),
      inventory_default_50: bench(() => itemsRepo.list({ limit: 50 })),
      inventory_page_300: bench(() => itemsRepo.list({ limit: 300 })),
      inventory_deep_offset_2500: bench(() => itemsRepo.list({ limit: 50, offset: 2500 })),
      inventory_search_code: bench(() => itemsRepo.list({ search: items ? 'PERF-00001' : 'none', limit: 50 })),
      inventory_search_name: bench(() => itemsRepo.list({ search: items ? '性能测试物料00001' : 'none', limit: 50 })),
      ledger_default_200: bench(() => movesRepo.list({ limit: 200 })),
      ledger_search_code: bench(() => movesRepo.list({ search: items ? 'PERF-00001' : 'none', limit: 200 })),
      item_detail: bench(() => itemsRepo.detail ? itemsRepo.detail('perf-item-0') : itemsRepo.get(items ? 'perf-item-0' : 'none'))
    }
    seedOneItem()
    const writes = {}
    const buyRuns = 5
    const buys = []
    const issues = []
    for (let i = 0; i < buyRuns; i++) {
      const docNo = `BENCH-P-${++serial}`
      const started = performance.now()
      const draft = purchaseService.createDraft({ documentNo: docNo, businessDate: Date.now(), lines: [{ itemId: 'bench-write-item', quantity: '2', unitCost: '10.5' }] })
      const afterDraft = performance.now()
      purchaseService.confirm(draft.id)
      const afterConfirm = performance.now()
      buys.push({ draftMs: afterDraft - started, confirmMs: afterConfirm - afterDraft, totalMs: afterConfirm - started })
    }
    for (let i = 0; i < buyRuns; i++) {
      const docNo = `BENCH-I-${++serial}`
      const started = performance.now()
      const draft = issueService.createDraft({ documentNo: docNo, businessDate: Date.now(), reason: 'sale', lines: [{ itemId: 'bench-write-item', quantity: '1' }] })
      const afterDraft = performance.now()
      issueService.confirm(draft.id)
      const afterConfirm = performance.now()
      issues.push({ draftMs: afterDraft - started, confirmMs: afterConfirm - afterDraft, totalMs: afterConfirm - started })
    }
    writes.purchase_total = stats(buys.map(b => b.totalMs))
    writes.purchase_createDraft = stats(buys.map(b => b.draftMs))
    writes.purchase_confirm = stats(buys.map(b => b.confirmMs))
    writes.issue_total = stats(issues.map(b => b.totalMs))
    writes.issue_createDraft = stats(issues.map(b => b.draftMs))
    writes.issue_confirm = stats(issues.map(b => b.confirmMs))
    return { ...meta, read, writes }
  } finally {
    closeDatabase()
    rmSync(dir, { recursive: true, force: true })
  }
}

const report = { generatedAt: new Date().toISOString(), node: process.version, platform: process.platform, results: [] }
try {
  report.results.push(measure('empty', { items: 0, movesPerItem: 20 }))
  report.results.push(measure('medium', { items: 1000, movesPerItem: 20 }))
  report.results.push(measure('large', { items: 5000, movesPerItem: 20 }))
  const text = JSON.stringify(report, null, 2)
  if (outFile) writeFileSync(resolve(outFile), text + '\n', 'utf8')
  for (const r of report.results) {
    console.log(`\n== ${r.label}: ${r.items} items / ${r.moves} moves ==`)
    for (const [name, s] of Object.entries(r.read)) console.log(`${name.padEnd(30)} median ${String(s.medianMs).padStart(8)} ms  min ${s.minMs}  max ${s.maxMs}`)
    for (const name of ['purchase_total', 'purchase_confirm', 'issue_total', 'issue_confirm']) console.log(`${name.padEnd(30)} median ${r.writes[name].medianMs} ms  min ${r.writes[name].minMs}  max ${r.writes[name].maxMs}`)
  }
} catch (error) {
  closeDatabase()
  console.error(error)
  process.exitCode = 1
}
