import { readFileSync } from 'node:fs'
import { posix } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import type { InitializationRow } from '../../shared/stock-initialization'
import type { ItemType } from '../../shared/types'

// Reads only the two named sheets in the StockFlow adaptation workbook.
// Excel files are ZIP containers. No macros or external relationships are followed.
function entries(bytes: Buffer): Map<string, Buffer> {
  if (bytes.length > 32 * 1024 * 1024) throw new Error('工作簿超过 32 MB')
  let end = -1
  for (let p = bytes.length - 22; p >= Math.max(0, bytes.length - 65557); p--) {
    if (bytes.readUInt32LE(p) === 0x06054b50 && p + 22 + bytes.readUInt16LE(p + 20) === bytes.length) {
      end = p; break
    }
  }
  if (end < 0) throw new Error('不是支持的 XLSX 工作簿')
  const count = bytes.readUInt16LE(end + 10)
  if (count > 2000) throw new Error('工作簿文件数量超出限制')
  let p = bytes.readUInt32LE(end + 16)
  let total = 0
  const result = new Map<string, Buffer>()
  for (let i = 0; i < count; i++) {
    if (p + 46 > end || bytes.readUInt32LE(p) !== 0x02014b50) throw new Error('工作簿目录无效')
    const method = bytes.readUInt16LE(p + 10)
    const compressed = bytes.readUInt32LE(p + 20)
    const size = bytes.readUInt32LE(p + 24)
    const nameLen = bytes.readUInt16LE(p + 28)
    const extra = bytes.readUInt16LE(p + 30)
    const comment = bytes.readUInt16LE(p + 32)
    const offset = bytes.readUInt32LE(p + 42)
    const name = bytes.toString('utf8', p + 46, p + 46 + nameLen)
    total += size
    if (total > 128 * 1024 * 1024 || offset + 30 > bytes.length) throw new Error('工作簿内容超出限制')
    if (bytes.readUInt32LE(offset) !== 0x04034b50) throw new Error('工作簿内容无效')
    const start = offset + 30 + bytes.readUInt16LE(offset + 26) + bytes.readUInt16LE(offset + 28)
    if (start + compressed > bytes.length) throw new Error('工作簿内容不完整')
    const raw = bytes.subarray(start, start + compressed)
    if (name === 'xl/workbook.xml' || name === 'xl/_rels/workbook.xml.rels' ||
        name === 'xl/sharedStrings.xml' || /^xl\/worksheets\/[^/]+\.xml$/.test(name)) {
      const data = method === 0 ? raw : method === 8 ? inflateRawSync(raw, { maxOutputLength: size + 1 }) : null
      if (!data || data.length !== size) throw new Error('不支持的工作簿压缩格式')
      result.set(name, data)
    }
    p += 46 + nameLen + extra + comment
  }
  return result
}

function decode(s: string): string {
  return s.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, entity: string) => {
    const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
    if (entity[0] !== '#') return named[entity] ?? ''
    const n = entity[1]?.toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1))
    return n <= 0x10ffff ? String.fromCodePoint(n) : ''
  })
}
function attr(tag: string, key: string): string {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = new RegExp('(?:^|\\s)' + escaped + '=["\']([^"\']*)["\']').exec(tag)
  return m ? decode(m[1]!) : ''
}
function texts(xml: string): string {
  return Array.from(xml.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g), m => decode(m[1]!)).join('')
}
function sheetRows(xml: string, strings: string[]): Map<number, Map<string, string>> {
  const rows = new Map<number, Map<string, string>>()
  const cells = /<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g
  for (const m of xml.matchAll(cells)) {
    const ref = /^([A-Z]+)(\d+)$/.exec(attr(m[1]!, 'r'))
    if (!ref) continue
    const row = Number(ref[2]), col = ref[1]!
    if (row > 100000) throw new Error('工作表行数超出限制')
    const type = attr(m[1]!, 't'), body = m[2] ?? ''
    const v = /<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/.exec(body)?.[1] ?? ''
    const value = type === 's' ? strings[Number(v)] ?? '' : type === 'inlineStr' ? texts(body) : decode(v)
    if (!rows.has(row)) rows.set(row, new Map())
    rows.get(row)!.set(col, value)
  }
  return rows
}

export function readInitializationWorkbook(file: string): InitializationRow[] {
  const zip = entries(readFileSync(file))
  const xml = (name: string): string => {
    const b = zip.get(name)
    if (!b) throw new Error('缺少工作簿内容：' + name)
    return b.toString('utf8')
  }
  const rels = new Map<string, string>()
  for (const m of xml('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b([^>]*?)\/>/g)) {
    const target = attr(m[1]!, 'Target')
    const path = target.startsWith('/') ? target.slice(1) : posix.normalize(posix.join('xl', target))
    rels.set(attr(m[1]!, 'Id'), path)
  }
  const sheets = new Map<string, string>()
  for (const m of xml('xl/workbook.xml').matchAll(/<(?:\w+:)?sheet\b([^>]*?)\/>/g))
    sheets.set(attr(m[1]!, 'name'), rels.get(attr(m[1]!, 'r:id')) ?? '')
  const strings = zip.has('xl/sharedStrings.xml')
    ? Array.from(xml('xl/sharedStrings.xml').matchAll(/<(?:\w+:)?si(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?si>/g), m => texts(m[1]!)) : []
  const read = (name: string): Map<number, Map<string, string>> => {
    const target = sheets.get(name)
    if (!target || !/^xl\/worksheets\/[^/]+\.xml$/.test(target)) throw new Error('缺少工作表：' + name)
    return sheetRows(xml(target), strings)
  }
  const materials = read('物料档案'), opening = read('期初库存汇总')
  const mh = materials.get(1), oh = opening.get(1)
  const expectedM = ['商品编号','商品名称','原商品类别','规格型号','商品备注','基本单位','StockFlow 类型候选']
  const expectedO = ['商品编号','商品名称','基本单位','系统库存','盘点库存','盘点减系统','原单位成本','候选期初金额']
  const letter = (i: number): string => String.fromCharCode(65 + i)
  if (!mh || !oh || expectedM.some((v, i) => mh.get(letter(i)) !== v) ||
      expectedO.some((v, i) => oh.get(letter(i)) !== v)) throw new Error('工作表字段与适配模板不一致')
  const balances = new Map<string, Map<string, string>>()
  for (const [r, row] of opening) {
    if (r === 1 || !row.get('A')?.trim()) continue
    const code = row.get('A')!.trim().toLowerCase()
    if (balances.has(code)) throw new Error('期初库存编码重复：' + code)
    balances.set(code, row)
  }
  const types = new Set(['RM','WIP','FG','BOUGHT_OUT','CONSUMABLE','ASSET'])
  const seen = new Set<string>(), result: InitializationRow[] = []
  for (const [r, row] of materials) {
    if (r === 1) continue
    const code = row.get('A')?.trim() ?? ''
    if (!code) {
      if ([...row.values()].some(v => v.trim())) throw new Error('物料档案缺少编码，行 ' + r)
      continue
    }
    const key = code.toLowerCase()
    if (seen.has(key)) throw new Error('物料编码重复：' + code)
    seen.add(key)
    const balance = balances.get(key)
    if (!balance) throw new Error('缺少期初库存：' + code)
    const type = row.get('G')?.trim() ?? ''
    const nullable = (v: string | undefined): string | null => v?.trim() ? v.trim() : null
    result.push({
      code, name: row.get('B')?.trim() || code, category: row.get('C') ?? '',
      specification: row.get('D') ?? '', notes: row.get('E') ?? '', unit: row.get('F')?.trim() ?? '',
      type: types.has(type) ? type as ItemType :
        ({ '原材': 'RM', '半成品': 'WIP', '辅材': 'CONSUMABLE', '螺丝': 'RM' } as Record<string, ItemType>)[row.get('C') ?? ''] ?? null,
      sourceRow: Number(row.get('H') || r),
      count: nullable(balance.get('E')), unitCost: nullable(balance.get('G')),
      candidateAmount: nullable(balance.get('H'))
    })
  }
  if (!result.length || result.length !== balances.size) throw new Error('物料与期初库存编码数量不一致')
  return result
}
