import { useMemo, useState } from 'react'
import type { ItemType } from '@shared/types'
import type { InitializationEdit, InitializationPreview, InitializationResult, InitializationReview } from '@shared/stock-initialization'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

const types: [ItemType, string][] = [
  ['RM', '原材料'], ['WIP', '在制品（半成品）'], ['FG', '成品'], ['BOUGHT_OUT', '外购物品'],
  ['CONSUMABLE', '消耗品'], ['ASSET', '资产']
]
const selectClass = 'rounded-md border bg-background px-2 py-1 text-sm'
const scaledDisplay = (s: string, places: number): string => {
  const v = BigInt(s), scale = 10n ** BigInt(places)
  return (v / scale).toString() + '.' + (v % scale).toString().padStart(places, '0')
}

export function StockInitializationPage(): React.JSX.Element {
  const [preview, setPreview] = useState<InitializationPreview | null>(null)
  const [edits, setEdits] = useState<InitializationEdit[]>([])
  const [review, setReview] = useState<InitializationReview | null>(null)
  const [result, setResult] = useState<InitializationResult | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [allowPending, setAllowPending] = useState(false)
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [category, setCategory] = useState('')
  const [mapping, setMapping] = useState<ItemType | ''>('')
  const categories = useMemo(() => [...new Set(preview?.rows.map(r => r.category) ?? [])], [preview])
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (preview?.rows ?? []).map((r, i) => ({ r, i })).filter(({ r, i }) =>
      (!q || (r.code + r.name + r.specification + r.category).toLowerCase().includes(q)) &&
      (!category || r.category === category) && !!edits[i])
  }, [preview, search, category, edits])
  const pageSize = 25
  const lineMap = useMemo(() => new Map(review?.lines.map(l => [l.code, l]) ?? []), [review])
  function invalidate(): void { setReview(null); setConfirmed(false); setAllowPending(false); setResult(null) }
  function update(i: number, patch: Partial<InitializationEdit>): void {
    setEdits(old => old.map((e, j) => j === i ? { ...e, ...patch } : e))
    invalidate()
  }
  async function choose(): Promise<void> {
    setBusy(true); setError('')
    try {
      const p = await window.api.stockInitialization.choose()
      if (!p) return
      setPreview(p)
      setEdits(p.rows.map(r => ({ code: r.code, type: r.type, unit: r.unit || '个', adjustment: '0', amountOverride: null, basis: '' })))
      setCategory(''); setSearch(''); setPage(0); setMapping(''); invalidate()
    } catch (e) { setError(String(e)) } finally { setBusy(false) }
  }
  async function calculate(): Promise<void> {
    if (!preview) return
    setBusy(true); setError(''); setConfirmed(false)
    try { setReview(await window.api.stockInitialization.review(preview.token, edits)) }
    catch (e) { setError(String(e)) } finally { setBusy(false) }
  }
  async function execute(): Promise<void> {
    if (!preview || !review || !confirmed || review.errors.length) return
    setBusy(true); setError('')
    try {
      const r = await window.api.stockInitialization.execute(preview.token, edits, allowPending)
      setResult(r); setPreview(null); setReview(null); setEdits([]); setConfirmed(false)
    } catch (e) { setError(String(e)) } finally { setBusy(false) }
  }
  async function exportReport(): Promise<void> {
    if (!result) return
    try { await window.api.stockInitialization.exportReport(result.batchId) }
    catch (e) { setError(String(e)) }
  }
  function applyMapping(): void {
    if (!preview || !category || !mapping) return
    setEdits(old => old.map((e, i) => preview.rows[i]?.category === category ? { ...e, type: mapping } : e))
    invalidate()
  }
  return <div className="space-y-4 p-6">
    <div>
      <h1 className="text-2xl font-semibold">库存初始化</h1>
      <p className="text-sm text-muted-foreground">使用 StockFlow 适配工作簿建立单一库存。盘点基准为 2026-01-04，采购历史不会入账。</p>
    </div>
    <Button disabled={busy} onClick={() => void choose()}>选择适配工作簿</Button>
    {error && <p className="text-sm text-destructive">{error}</p>}
    {result && <div className="rounded-md border p-3 text-sm">
      初始化完成，批次 {result.batchId}。创建 {result.count} 个物料，成本待初始化 {result.pendingCount} 个。
      <p>备份位置 {result.backupPath}</p>
      <p>最终数量 {scaledDisplay(result.quantityScaled, 4)} · 已知金额 ¥{scaledDisplay(result.amountMinor, 2)}</p>
      {result.warnings.length > 0 && <details><summary>查看待初始化清单</summary>
        {result.warnings.map((w, i) => <p key={i}>{w}</p>)}
      </details>}
      <Button variant="outline" onClick={() => void exportReport()}>导出批次结果及异常清单</Button>
    </div>}
    {preview && <>
      <p className="text-sm">文件 {preview.fileName} · 物料 {preview.rows.length} 个</p>
      {preview.problems.length > 0 && <div className="text-sm text-destructive">
        数据库不满足初始化条件，需先处理以下问题。
        {preview.problems.slice(0, 20).map((p, i) => <p key={i}>{p}</p>)}
      </div>}
      <div className="flex flex-wrap items-center gap-2 rounded-md border p-3">
        <span className="text-sm">按原类别设置类型</span>
        <select className={selectClass} value={category} onChange={e => { setCategory(e.target.value); setPage(0) }}>
          <option value="">全部类别</option>
          {categories.map(c => <option key={c} value={c}>{c || '空类别'}</option>)}
        </select>
        <select className={selectClass} value={mapping} onChange={e => setMapping(e.target.value as ItemType | '')}>
          <option value="">选择类型</option>
          {types.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
        </select>
        <Button variant="outline" disabled={!category || !mapping || busy} onClick={applyMapping}>应用到该类别全部物料</Button>
      </div>
      <Input placeholder="搜索编码、名称、规格或类别" value={search} onChange={e => { setSearch(e.target.value); setPage(0) }} />
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-left text-sm">
          <thead className="bg-muted"><tr>{['编码 / 名称', '规格 / 原类别', '类型', '单位', '原盘点', '调整数量', '原单位成本', '覆盖总金额 / 依据', '预览数量 / 金额'].map(h =>
            <th key={h} className="whitespace-nowrap p-2">{h}</th>)}</tr></thead>
          <tbody>{filtered.slice(page * pageSize, (page + 1) * pageSize).map(({ r, i }) => {
            const e = edits[i]!, line = lineMap.get(r.code)
            return <tr key={r.code} className="border-t align-top">
              <td className="min-w-36 p-2">{r.code}<p>{r.name}</p></td>
              <td className="min-w-32 p-2">{r.specification || '—'}<p className="text-muted-foreground">{r.category}</p></td>
              <td className="p-2"><select className={selectClass} value={e.type ?? ''} onChange={v => update(i, { type: v.target.value as ItemType || null })}>
                <option value="">待分类</option>{types.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
              </select></td>
              <td className="p-2"><Input className="w-20" value={e.unit} onChange={v => update(i, { unit: v.target.value })} />
                {!r.unit && <p className="text-xs text-amber-600">原单位缺失，暂用个</p>}</td>
              <td className="p-2">{r.count ?? '未盘点'}</td>
              <td className="p-2"><Input className="w-24" value={e.adjustment} onChange={v => update(i, { adjustment: v.target.value })} /></td>
              <td className="p-2">{r.unitCost ?? '未知'}</td>
              <td className="space-y-1 p-2">
                <Input className="w-28" placeholder="自动计算" value={e.amountOverride ?? ''} onChange={v => update(i, { amountOverride: v.target.value || null })} />
                <Input className="w-36" placeholder="覆盖金额依据" value={e.basis} onChange={v => update(i, { basis: v.target.value })} />
              </td>
              <td className="p-2">{line ? <>{line.finalQuantity}<p>{line.amount ?? '成本待初始化'}</p></> : '待预览'}</td>
            </tr>
          })}</tbody>
        </table>
      </div>
      <div className="flex items-center gap-3 text-sm">
        <Button variant="outline" disabled={page === 0} onClick={() => setPage(p => p - 1)}>上一页</Button>
        {page + 1} / {Math.max(1, Math.ceil(filtered.length / pageSize))}
        <Button variant="outline" disabled={(page + 1) * pageSize >= filtered.length} onClick={() => setPage(p => p + 1)}>下一页</Button>
      </div>
      <Button disabled={busy} onClick={() => void calculate()}>计算并预览最终结果</Button>
      {review && <div className="space-y-2 rounded-md border p-3 text-sm">
        <p>物料 {review.count} 个 · 最终数量 {scaledDisplay(review.quantityScaled, 4)} · 已知金额 ¥{scaledDisplay(review.amountMinor, 2)} · 成本待初始化 {review.pendingCount} 个</p>
        {review.errors.length > 0 && <div className="text-destructive">
          共 {review.errors.length} 项错误，请处理后重新预览。
          <details><summary>查看全部错误</summary>{review.errors.map((v, i) => <p key={i}>{v}</p>)}</details>
        </div>}
        {review.warnings.length > 0 && <details><summary>查看成本待确认清单</summary>
          {review.warnings.map((v, i) => <p key={i}>{v}</p>)}
        </details>}
        {review.pendingCount > 0 && <label className="flex gap-2"><input type="checkbox" checked={allowPending} onChange={e => setAllowPending(e.target.checked)} />
          同意保留未知成本为待初始化，暂不能进行成本业务</label>}
        <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
          已核对数量、成本依据和类型，确认初始化前自动备份</label>
        <Button disabled={busy || !confirmed || !!review.errors.length || (review.pendingCount > 0 && !allowPending)}
          onClick={() => void execute()}>备份并执行初始化</Button>
      </div>}
    </>}
  </div>
}
