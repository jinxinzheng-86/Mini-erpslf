import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useItems, useOverview } from '@/hooks/use-data'
import { useUiStore } from '@/store/ui'
import { ITEM_TYPES } from '@shared/types'
import type { ItemQuery } from '@shared/types'
import { ItemDetailSheet } from '@/features/item-detail-sheet'
import { usePageLoadTiming } from '@/hooks/use-perf'

function money(cents: number | null | undefined): string {
  if (cents == null) return '待初始化'
  const n = BigInt(cents)
  return '¥' + (n / 100n).toLocaleString('zh-CN') + '.' + (n % 100n).toString().padStart(2, '0')
}
function unitCost(micros: number | null | undefined): string {
  if (micros == null) return '—'
  const n = BigInt(micros)
  return '¥' + (n / 1000000n).toString() + '.' + (n % 1000000n).toString().padStart(6, '0')
}

export function DashboardPage(): React.JSX.Element {
  const navigate = useNavigate()
  const { openMoveForm, openItemId, setOpenItem } = useUiStore()
  const { data: overview, isLoading: statsLoading } = useOverview()
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<ItemQuery['sort']>('code')
  const [page, setPage] = useState(0)
  const { data, isLoading } = useItems({ search, sort, limit: 50, offset: page * 50 })
  usePageLoadTiming('dashboard', !statsLoading && !isLoading && !!overview && !!data, `rows=${data?.items.length ?? 0} total=${data?.total ?? 0}`)
  const tiles = [
    ['物料总数', overview?.itemCount.toLocaleString('zh-CN') ?? '—'],
    ['库存总金额', overview ? money(overview.inventoryValueMinor) : '—'],
    ['库存预警', overview?.belowReorderCount.toLocaleString('zh-CN') ?? '—'],
    ['待处理单据', overview?.pendingDocumentCount.toLocaleString('zh-CN') ?? '—']
  ]
  return <div className="space-y-4 p-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-2xl font-semibold">库存管理</h1>
      <div className="flex gap-2">
        <Button onClick={() => openMoveForm({ direction: 'in' })}>采购入库</Button>
        <Button variant="outline" onClick={() => openMoveForm({ direction: 'out' })}>普通出库</Button>
        <Button variant="outline" onClick={() => navigate('/stock-initialization')}>库存初始化</Button>
      </div>
    </div>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {tiles.map(([label, value]) => <div key={label} className="rounded-lg border p-4">
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      </div>)}
    </div>
    {!!overview?.pendingCostCount && <p className="text-sm text-muted-foreground">库存金额仅包含已确认成本。{overview.pendingCostCount} 项待确认成本的物料需先在物料详情中初始化成本。</p>}
    <div className="flex flex-wrap items-center gap-2">
      <h2 className="mr-2 text-lg font-semibold">库存明细</h2>
      <Input className="max-w-sm" placeholder="搜索编码、名称、规格" value={search}
        onChange={e => { setSearch(e.target.value); setPage(0) }} />
      <select className="rounded-md border bg-background px-2 py-2 text-sm" value={sort}
        onChange={e => { setSort(e.target.value as ItemQuery['sort']); setPage(0) }}>
        <option value="code">编码排序</option><option value="stock_desc">数量从高到低</option>
        <option value="stock_asc">数量从低到高</option><option value="value_desc">金额从高到低</option>
        <option value="value_asc">金额从低到高</option>
      </select>
    </div>
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full text-left text-sm">
        <thead className="bg-muted"><tr>{['编码','名称','规格型号','单位','库存数量','单位成本','库存金额','类型'].map(h =>
          <th key={h} className="whitespace-nowrap px-3 py-2">{h}</th>)}</tr></thead>
        <tbody>{(data?.items ?? []).map(item => <tr key={item.id} className="cursor-pointer border-t hover:bg-muted/40"
          onClick={() => useUiStore.getState().setOpenItem(item.id)}>
          <td className="px-3 py-2 font-mono">{item.code}</td><td className="px-3 py-2">{item.name}</td>
          <td className="px-3 py-2">{item.specification || '—'}</td><td className="px-3 py-2">{item.unit}{item.unitPending && '（待确认）'}</td>
          <td className="px-3 py-2 tabular-nums">{item.currentStock}</td>
          <td className="px-3 py-2">{item.costStatus === 'pending' ? '待初始化' : unitCost(item.averageCostMicros)}</td>
          <td className="px-3 py-2">{item.costStatus === 'pending' ? '待初始化' : money(item.inventoryValueMinor)}</td>
          <td className="px-3 py-2">{item.categoryPending ? '待分类' : ITEM_TYPES.find(t => t.value === item.type)?.label}</td>
        </tr>)}</tbody>
      </table>
      {!isLoading && !data?.total && <p className="p-4 text-sm text-muted-foreground">{search.trim() ? '没有匹配的库存记录，请调整搜索条件。' : '暂无库存记录，请先创建物料或办理采购入库。'}</p>}
    </div>
    <div className="flex items-center gap-3 text-sm">
      <Button variant="outline" disabled={!page} onClick={() => setPage(p => p - 1)}>上一页</Button>
      第 {page + 1} 页，共 {data?.total ?? 0} 条
      <Button variant="outline" disabled={(page + 1) * 50 >= (data?.total ?? 0)} onClick={() => setPage(p => p + 1)}>下一页</Button>
    </div>
    <ItemDetailSheet itemId={openItemId} onClose={() => setOpenItem(null)} />
  </div>
}
