// 生成只用于性能诊断的合成库存库；不会读取或写入正式用户数据目录。
import { existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { openDatabase, closeDatabase, getDb, queryOne } from '../src/main/db/connection.ts'

export function seedSynthetic(userDataPath, { items = 5000, movesPerItem = 20 } = {}) {
  if (movesPerItem < 1 || movesPerItem % 4 !== 0) throw new Error('movesPerItem 必须为 4 的倍数')
  const target = resolve(userDataPath)
  mkdirSync(target, { recursive: true })
  const dbFile = join(target, 'data', 'stockflow.db')
  if (existsSync(dbFile)) throw new Error('性能夹具目标已有数据库，拒绝覆盖: ' + dbFile)
  openDatabase(target)
  const db = getDb()
  const started = performance.now()
  const now = Date.now()
  const types = ['RM', 'RM', 'RM', 'WIP', 'FG', 'CONSUMABLE', 'ASSET']
  const insertItem = db.prepare(`INSERT INTO items
    (id, code, name, unit, type, opening_stock, reorder_level, specification, source_category,
     category_pending, unit_pending, search_blob, notes, created_at, updated_at)
    VALUES (?, ?, ?, '个', ?, 0, ?, ?, '合成性能测试', 0, 0, ?, NULL, ?, ?)`)
  const insertMove = db.prepare(`INSERT INTO stock_moves
    (id, moved_at, direction, item_id, qty, reason, reference_no, remarks, created_at,
     unit_cost_micros, amount_minor, cost_status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1000000, ?, 'known')`)
  const inMoves = movesPerItem * 3 / 4
  const outMoves = movesPerItem - inMoves
  const qtyPerItem = inMoves * 2 - outMoves
  const valuePerItem = inMoves * 200 - outMoves * 100
  try {
    db.exec('BEGIN')
    for (let i = 0; i < items; i++) {
      const code = 'PERF-' + String(i + 1).padStart(5, '0')
      const name = '性能测试物料' + String(i + 1).padStart(5, '0')
      const spec = 'SPEC-' + ((i * 17) % 997)
      const type = types[i % types.length]
      const reorder = i % 11 === 0 ? qtyPerItem + 10 : qtyPerItem + 5
      const blob = [code, name, spec, '合成性能测试', '库区A', 'R-' + (i % 40)].join(' ').toLowerCase()
      const ts = now - (items - i) * 1000
      insertItem.run('perf-item-' + i, code, name, type, reorder, spec, blob, ts, ts)
      for (let j = 0; j < movesPerItem; j++) {
        const isIn = j < inMoves
        const qty = isIn ? 2 : 1
        const amount = isIn ? 200 : 100
        const movedAt = now - (movesPerItem * items - (i * movesPerItem + j)) * 60_000
        insertMove.run(
          `perf-move-${i}-${j}`, movedAt, isIn ? 'in' : 'out', 'perf-item-' + i, qty,
          isIn ? 'purchase' : 'sale', `PERF-${isIn ? 'RK' : 'CK'}-${i + 1}-${j + 1}`,
          '合成性能测试流水', movedAt + 1, amount
        )
      }
    }
    db.exec('COMMIT')
    db.prepare(`UPDATE item_cost_balances SET quantity_scaled = ?, value_minor = ?, cost_status = 'ready', updated_at = ?`)
      .run(qtyPerItem * 10000, valuePerItem, now)
    const checks = queryOne('SELECT (SELECT COUNT(*) FROM items) items, (SELECT COUNT(*) FROM stock_moves) moves, (SELECT COUNT(*) FROM item_cost_balances WHERE cost_status = ?) ready', ['ready'])
    return { userDataPath: target, items, moves: items * movesPerItem, qtyPerItem, valuePerItem, generationMs: performance.now() - started, checks }
  } catch (error) {
    try { db.exec('ROLLBACK') } catch { /* 事务可能已结束 */ }
    throw error
  } finally {
    closeDatabase()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  const get = (key, fallback) => {
    const at = args.indexOf(key)
    return at >= 0 && args[at + 1] ? args[at + 1] : fallback
  }
  const out = get('--out')
  if (!out) throw new Error('用法：node --experimental-strip-types --import ./scripts/cost-test-loader.mjs ./scripts/perf-fixture.mjs --out <userData目录> [--items 5000] [--moves 20]')
  const result = seedSynthetic(out, { items: Number(get('--items', '5000')), movesPerItem: Number(get('--moves', '20')) })
  console.log(JSON.stringify(result, null, 2))
}
