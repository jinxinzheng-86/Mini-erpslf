import { useEffect, useState } from 'react'
import { SearchIcon } from 'lucide-react'
import { ITEM_TYPES } from '@shared/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { PageContainer, PageHeader, SectionCard } from '@/components/page-layout'
import { ItemDetailSheet } from '@/features/item-detail-sheet'
import { useDebouncedValue } from '@/hooks/use-debounce'
import { usePageLoadTiming } from '@/hooks/use-perf'
import { useItems } from '@/hooks/use-data'
import { useUiStore } from '@/store/ui'
import { formatMoneyMinor, formatQty, formatUnitCostMicros } from '@/lib/format'

const PAGE_SIZE = 50
const SORTS = [
  { value: 'code', label: '按编码' },
  { value: 'name', label: '按名称' },
  { value: 'stock_desc', label: '库存从高到低' },
  { value: 'stock_asc', label: '库存从低到高' },
  { value: 'value_desc', label: '金额从高到低' },
  { value: 'value_asc', label: '金额从低到高' }
] as const

export function InventoryPage(): React.JSX.Element {
  const { openItemId, setOpenItem } = useUiStore()
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<(typeof SORTS)[number]['value']>('code')
  const [page, setPage] = useState(0)
  const querySearch = useDebouncedValue(search, 250).trim()
  useEffect(() => { setPage(0) }, [querySearch, sort])
  const { data, isLoading, isPlaceholderData } = useItems({
    search: querySearch || undefined, sort, scope: 'active', limit: PAGE_SIZE, offset: page * PAGE_SIZE
  })
  usePageLoadTiming('inventory', !isLoading && !!data, `rows=${data?.items.length ?? 0} total=${data?.total ?? 0}`)
  const total = data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  return (
    <PageContainer>
      <PageHeader title="库存查询" description="实时库存数量、加权平均成本与库存金额；单据确认后数值随之更新。" />
      <SectionCard
        title="库存明细"
        description={data ? `共 ${total.toLocaleString('zh-CN')} 项物料` : '正在加载…'}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-64">
              <SearchIcon className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input className="h-8 pl-8" placeholder="搜索编码、名称、规格" value={search} onChange={(event) => setSearch(event.target.value)} />
            </div>
            <select
              aria-label="库存排序"
              className="h-8 rounded-md border bg-background px-2 text-sm"
              value={sort}
              onChange={(event) => setSort(event.target.value as typeof sort)}
            >
              {SORTS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </div>
        }
      >
        {isLoading && !data ? (
          <div className="space-y-2 p-4"><Skeleton className="h-10" /><Skeleton className="h-10" /><Skeleton className="h-10" /></div>
        ) : !data?.items.length ? (
          <div className="px-4 py-12 text-center text-sm text-muted-foreground">
            {querySearch ? '没有匹配的库存记录，请调整搜索条件。' : '暂无库存记录。请先到物料档案新建物料，或办理采购入库。'}
          </div>
        ) : (
          <div className={`overflow-x-auto ${isPlaceholderData ? 'opacity-60' : ''}`}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-32">编码</TableHead>
                  <TableHead>名称</TableHead>
                  <TableHead>规格型号</TableHead>
                  <TableHead className="w-16">单位</TableHead>
                  <TableHead className="w-36 text-right">库存数量</TableHead>
                  <TableHead className="w-36 text-right">平均成本</TableHead>
                  <TableHead className="w-36 text-right">库存金额</TableHead>
                  <TableHead className="w-24">类型</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((item) => (
                  <TableRow key={item.id} className="cursor-pointer" onClick={() => setOpenItem(item.id)}>
                    <TableCell className="font-mono text-xs">{item.code}</TableCell>
                    <TableCell className="font-medium">{item.name}</TableCell>
                    <TableCell className="text-muted-foreground">{item.specification || '—'}</TableCell>
                    <TableCell>{item.unit}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatQty(item.currentStock)}
                      {item.belowReorder && <Badge variant="warning" className="ml-2">预警</Badge>}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {item.costStatus === 'pending' ? <span className="text-amber-600">待初始化</span> : formatUnitCostMicros(item.averageCostMicros)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {item.costStatus === 'pending' ? '待初始化' : formatMoneyMinor(item.inventoryValueMinor)}
                    </TableCell>
                    <TableCell className="text-muted-foreground">{ITEM_TYPES.find((type) => type.value === item.type)?.label ?? item.type}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <div className="flex items-center gap-3 border-t px-4 py-2.5 text-sm">
          <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage((value) => Math.max(0, value - 1))}>上一页</Button>
          <span className="text-muted-foreground">第 {Math.min(page + 1, pages)} / {pages} 页 · 共 {total.toLocaleString('zh-CN')} 条</span>
          <Button variant="outline" size="sm" disabled={page + 1 >= pages} onClick={() => setPage((value) => value + 1)}>下一页</Button>
        </div>
      </SectionCard>
      <ItemDetailSheet itemId={openItemId} onClose={() => setOpenItem(null)} />
    </PageContainer>
  )
}
