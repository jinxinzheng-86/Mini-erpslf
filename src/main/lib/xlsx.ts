import { readFileSync, writeFileSync } from 'node:fs'
import { posix } from 'node:path'
import { deflateRawSync, inflateRawSync } from 'node:zlib'

export type XlsxCell = string | number | null | undefined

export interface XlsxSheet {
  name: string
  rows: XlsxCell[][]
  widths?: number[]
  /** 用格式突出首行（模板表头）。 */
  header?: boolean
} 

/* ------------------------------- 写 XLSX -------------------------------- */

function xml(value: string): string {
  return value
    .replace(/[^\x09\x0A\x0D\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;')
}

function col(index: number): string {
  let n = index + 1, s = ''
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26) }
  return s
}

const XLSX_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006/relationships'
const CONTENT = 'http://schemas.openxmlformats.org/package/2006/content-types'

function sheetXml(sheet: XlsxSheet): string {
  const rows = sheet.rows.map((row, r) => {
    const cells = row.map((value, c) => {
      if (value == null || value === '') return ''
      const ref = col(c) + (r + 1)
      const style = r === 0 && sheet.header ? ' s="1"' : ''
      if (typeof value === 'number') {
        if (!Number.isFinite(value)) return ''
        return `<c r="${ref}"><v>${value}</v></c>`
      }
      return `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${xml(value)}</t></is></c>`
    }).join('')
    return `<row r="${r + 1}">${cells}</row>`
  }).join('')
  const filterRange = sheet.header && sheet.rows[0]?.length
    ? `A1:${col((sheet.rows[0]?.length ?? 1) - 1)}${Math.max(1, sheet.rows.length)}`
    : ''
  const cols = sheet.widths?.length
    ? `<cols>${sheet.widths.map((width, i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`).join('')}</cols>`
    : ''
  const pane = sheet.header ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' : ''
  const auto = filterRange ? `<autoFilter ref="${filterRange}"/>` : ''
  return `${XLSX_HEAD}<worksheet xmlns="${NS}">${pane}${cols}<sheetData>${rows}</sheetData>${auto}</worksheet>`
}

function stylesXml(): string {
  return `${XLSX_HEAD}<styleSheet xmlns="${NS}">` +
    '<fonts count="2"><font><sz val="11"/><name val="Microsoft YaHei"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Microsoft YaHei"/></font></fonts>' +
    '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F4E78"/><bgColor indexed="64"/></patternFill></fill></fills>' +
    '<borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf></cellXfs>' +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()
function crc32(data: Buffer): number {
  let c = 0xffffffff
  for (const b of data) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function zip(entries: { name: string; data: Buffer }[]): Buffer {
  const now = new Date()
  const time = ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | (Math.floor(now.getSeconds() / 2) & 0x1f)
  const date = (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) | (((now.getMonth() + 1) & 0xf) << 5) | (now.getDate() & 0x1f)
  const parts: Buffer[] = [], central: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8')
    const compressed = deflateRawSync(entry.data)
    const crc = crc32(entry.data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(8, 8); local.writeUInt16LE(time, 10); local.writeUInt16LE(date, 12)
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(compressed.length, 18); local.writeUInt32LE(entry.data.length, 22)
    local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28)
    parts.push(local, name, compressed)
    const dir = Buffer.alloc(46)
    dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt16LE(0x0800, 8)
    dir.writeUInt16LE(8, 10); dir.writeUInt16LE(time, 12); dir.writeUInt16LE(date, 14)
    dir.writeUInt32LE(crc, 16); dir.writeUInt32LE(compressed.length, 20); dir.writeUInt32LE(entry.data.length, 24)
    dir.writeUInt16LE(name.length, 28); dir.writeUInt16LE(0, 30); dir.writeUInt16LE(0, 32); dir.writeUInt16LE(0, 34)
    dir.writeUInt16LE(0, 36); dir.writeUInt32LE(0, 38); dir.writeUInt32LE(offset, 42)
    central.push(dir, name)
    offset += local.length + name.length + compressed.length
  }
  const directory = Buffer.concat(central)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(0, 4); eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(directory.length, 12); eocd.writeUInt32LE(offset, 16); eocd.writeUInt16LE(0, 20)
  return Buffer.concat([...parts, directory, eocd])
}

/** 生成最小但完整可读的 XLSX；所有文字以 inlineStr 保存，避免共享字符串索引。 */
export function buildXlsx(sheets: XlsxSheet[]): Buffer {
  if (!sheets.length || sheets.length > 30) throw new Error('工作表数量无效')
  const used = new Set<string>()
  for (const sheet of sheets) {
    if (!sheet.name || sheet.name.length > 31 || /[\\/?*:\[\]]/.test(sheet.name)) throw new Error('工作表名称无效：' + sheet.name)
    if (used.has(sheet.name.toLowerCase())) throw new Error('工作表名称重复：' + sheet.name)
    used.add(sheet.name.toLowerCase())
    if (sheet.rows.length > 100000) throw new Error('工作表行数超出限制')
  }
  const entries: { name: string; data: Buffer }[] = []
  const add = (name: string, body: string | Buffer): void => { entries.push({ name, data: Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8') }) }
  const content = [`${XLSX_HEAD}<Types xmlns="${CONTENT}">`,
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
    ...sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`),
    '</Types>'].join('')
  add('[Content_Types].xml', content)
  add('_rels/.rels', `${XLSX_HEAD}<Relationships xmlns="${PACKAGE}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`)
  add('xl/workbook.xml', `${XLSX_HEAD}<workbook xmlns="${NS}" xmlns:r="${REL}"><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`)
  add('xl/_rels/workbook.xml.rels', `${XLSX_HEAD}<Relationships xmlns="${PACKAGE}">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`)
  add('xl/styles.xml', stylesXml())
  sheets.forEach((sheet, i) => add(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(sheet)))
  return zip(entries)
}

export function writeXlsx(path: string, sheets: XlsxSheet[]): void {
  writeFileSync(path, buildXlsx(sheets))
}

/* ------------------------------- 读 XLSX -------------------------------- */

function entries(bytes: Buffer): Map<string, Buffer> {
  if (bytes.length > 32 * 1024 * 1024) throw new Error('工作簿超过 32 MB')
  let end = -1
  for (let p = bytes.length - 22; p >= Math.max(0, bytes.length - 65557); p--) {
    if (bytes.readUInt32LE(p) === 0x06054b50 && p + 22 + bytes.readUInt16LE(p + 20) === bytes.length) { end = p; break }
  }
  if (end < 0) throw new Error('不是支持的 .xlsx 工作簿（仅支持 Excel 2007 及以上）')
  const count = bytes.readUInt16LE(end + 10)
  if (count > 2000) throw new Error('工作簿文件数量超出限制')
  let p = bytes.readUInt32LE(end + 16), total = 0
  const result = new Map<string, Buffer>()
  for (let i = 0; i < count; i++) {
    if (p + 46 > end || bytes.readUInt32LE(p) !== 0x02014b50) throw new Error('工作簿目录无效')
    const method = bytes.readUInt16LE(p + 10), compressed = bytes.readUInt32LE(p + 20), size = bytes.readUInt32LE(p + 24)
    const nameLen = bytes.readUInt16LE(p + 28), extra = bytes.readUInt16LE(p + 30), comment = bytes.readUInt16LE(p + 32)
    const offset = bytes.readUInt32LE(p + 42)
    const name = bytes.toString('utf8', p + 46, p + 46 + nameLen)
    total += size
    if (total > 128 * 1024 * 1024 || offset + 30 > bytes.length) throw new Error('工作簿内容超出限制')
    if (bytes.readUInt32LE(offset) !== 0x04034b50) throw new Error('工作簿内容无效')
    const start = offset + 30 + bytes.readUInt16LE(offset + 26) + bytes.readUInt16LE(offset + 28)
    if (start + compressed > bytes.length) throw new Error('工作簿内容不完整')
    if (name === 'xl/workbook.xml' || name === 'xl/_rels/workbook.xml.rels' || name === 'xl/sharedStrings.xml' || /^xl\/worksheets\/[^/]+\.xml$/.test(name)) {
      const raw = bytes.subarray(start, start + compressed)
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
  const m = new RegExp('(?:^|\\s)' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '=["\']([^"\']*)["\']').exec(tag)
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
    const row = Number(ref[2]), colName = ref[1]!
    if (row > 100000) throw new Error('工作表行数超出限制')
    const type = attr(m[1]!, 't'), body = m[2] ?? ''
    const v = /<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/.exec(body)?.[1] ?? ''
    const value = type === 's' ? strings[Number(v)] ?? '' : type === 'inlineStr' ? texts(body) : type === 'b' ? (v === '1' ? 'TRUE' : 'FALSE') : decode(v)
    if (!rows.has(row)) rows.set(row, new Map())
    rows.get(row)!.set(colName, value)
  }
  return rows
}

export interface ParsedWorkbook {
  sheetNames: string[]
  sheets: Map<string, Map<number, Map<string, string>>>
}

export function readXlsx(bytes: Buffer): ParsedWorkbook {
  const zip = entries(bytes)
  const text = (name: string): string => {
    const data = zip.get(name)
    if (!data) throw new Error('缺少工作簿内容：' + name)
    return data.toString('utf8')
  }
  const rels = new Map<string, string>()
  for (const m of text('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b([^>]*?)\/?\s*\/?>/g)) {
    const target = attr(m[1]!, 'Target')
    const path = target.startsWith('/') ? target.slice(1) : posix.normalize(posix.join('xl', target))
    rels.set(attr(m[1]!, 'Id'), path)
  }
  const strings = zip.has('xl/sharedStrings.xml')
    ? Array.from(text('xl/sharedStrings.xml').matchAll(/<(?:\w+:)?si(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?si>/g), m => texts(m[1]!)) : []
  const sheetNames: string[] = []
  const sheets = new Map<string, Map<number, Map<string, string>>>()
  for (const m of text('xl/workbook.xml').matchAll(/<(?:\w+:)?sheet\b([^>]*?)\/>/g)) {
    const name = attr(m[1]!, 'name')
    const target = rels.get(attr(m[1]!, 'r:id'))
    if (!target || !/^xl\/worksheets\/[^/]+\.xml$/.test(target)) throw new Error('缺少工作表：' + name)
    sheetNames.push(name)
    if (zip.has(target)) sheets.set(name, sheetRows(zip.get(target)!.toString('utf8'), strings))
  }
  return { sheetNames, sheets }
}

export function readXlsxFile(path: string): ParsedWorkbook {
  return readXlsx(readFileSync(path))
}
