import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { qk } from '@/lib/query-keys'
import { ArrowDownUpIcon, BoxesIcon, DownloadIcon, FileSpreadsheetIcon, MapPinIcon, PencilIcon, SearchIcon, UploadIcon, XIcon } from 'lucide-react'
import { toast } from 'sonner'
import type { ItemType } from '@shared/types'
import { ITEM_TYPES } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState } from '@/components/ui/empty-state'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ItemCode, ItemThumb, ItemTypeBadge, StockCell } from '@/components/stock-bits'
import { ItemDetailSheet } from '@/features/item-detail-sheet'
import { ItemImportDialog } from '@/features/item-import-dialog'
import { useItemLocations, useItems, useSuppliers } from '@/hooks/use-data'
import { useUiStore } from '@/store/ui'
import { formatQty, formatWeight, pluralise } from '@/lib/format'
import { cn } from '@/lib/utils'
import { usePageLoadTiming } from '@/hooks/use-perf'
import { useDebouncedValue } from '@/hooks/use-debounce'

function costText(value: number | null | undefined, decimals: number): string {
  if (value == null) return '—'
  const n = BigInt(value)
  const scale = 10n ** BigInt(decimals)
  return `¥${n / scale}.${(n % scale).toString().padStart(decimals, '0')}`
}

const STOCK_FILTERS = [
  { value: 'all', label: "全部库存" },
  { value: 'below_reorder', label: "低于补货点" },
  { value: 'negative', label: 'Negative' },
  { value: 'zero', label: 'Zero' },
  { value: 'in_stock', label: "有库存" },
  { value: 'no_reorder_level', label: "未设补货点" }
] as const

const SORTS = [
  { value: 'code', label: "编码" },
  { value: 'name', label: "名称" },
  { value: 'stock_asc', label: "库存最少" },
  { value: 'stock_desc', label: "库存最多" },
  { value: 'value_desc', label: "金额从高到低" },
  { value: 'value_asc', label: "金额从低到高" },
  { value: 'shortfall', label: "低于补货点最多" },
  { value: 'recent', label: "最近变更" },
  { value: 'location', label: "货架顺序" }
] as const

/**
 * The Item_Master sheet, with the Stock_Register sheet folded into it.
 *
 * Keeping them separate was the workbook's biggest structural problem: two lists of the
 * same items, joined by hand, with 774 rows of SUMIFS keeping one in step with the
 * other. Here stock is a computed column on the master itself.
 */
export function ItemsPage(): React.JSX.Element {
  const client = useQueryClient()
  const [categories, setCategories] = useState<string[]>([])
  const [categoryIndex, setCategoryIndex] = useState('')
  const [bulkType, setBulkType] = useState<ItemType | ''>('')
  const [bulkMessage, setBulkMessage] = useState('')
  const [bulkConfirmed, setBulkConfirmed] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  useEffect(() => { void window.api.items.pendingCategories().then(setCategories).catch(e => setBulkMessage(String(e))) }, [])
  async function classify(): Promise<void> {
    if (categoryIndex === '' || !bulkType || !bulkConfirmed) return
    try {
      const count = await window.api.items.classifyPending(categories[Number(categoryIndex)] ?? '', bulkType)
      setBulkMessage('已更新 ' + count + ' 个物料')
      setCategories(await window.api.items.pendingCategories())
      setCategoryIndex(''); setBulkConfirmed(false)
      await client.invalidateQueries({ queryKey: qk.itemsRoot })
    } catch (e) { setBulkMessage(String(e)) }
  }
  async function exportExcelTemplate(): Promise<void> {
    try {
      const saved = await window.api.items.exportExcelTemplate()
      if (saved.path) toast.success(`Excel 模板已导出：${saved.rowCount} 条物料`, { description: saved.path })
    } catch (err) { toast.error('导出 Excel 模板失败', { description: err instanceof Error ? err.message : String(err) }) }
  }
  const { itemFilters, setItemFilters, resetItemFilters, openItemForm, openMoveForm, setOpenItem, openItemId, searchFocusToken } =
    useUiStore()
  const [searchText, setSearchText] = useState(itemFilters.search ?? '')
  const [page, setPage] = useState(0)
  const debouncedSearch = useDebouncedValue(searchText, 250)
  useEffect(() => {
    if ((itemFilters.search ?? '') !== debouncedSearch) setItemFilters({ search: debouncedSearch })
  }, [debouncedSearch, itemFilters.search, setItemFilters])
  useEffect(() => { setPage(0) }, [itemFilters])
  const { data, isLoading, isPlaceholderData } = useItems({ ...itemFilters, limit: 50, offset: page * 50 })
  usePageLoadTiming('items', !isLoading && !!data, `rows=${data?.items.length ?? 0} total=${data?.total ?? 0}`)
  const { data: suppliers } = useSuppliers()
  const { data: locations } = useItemLocations()
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (searchFocusToken > 0) searchRef.current?.focus()
  }, [searchFocusToken])

  const items = data?.items ?? []
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / 50))
  const filtered =
    !!itemFilters.search ||
    itemFilters.type !== 'all' ||
    (itemFilters.stockFilter && itemFilters.stockFilter !== 'all') ||
    !!itemFilters.supplierIds?.length ||
    !!itemFilters.locations?.length

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-start justify-between gap-3 px-4 pb-3 pt-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">物料档案</h1>
          <p className="mt-1 text-sm text-muted-foreground">维护物料编码、规格型号、单位、类型和补货点；点击行查看详情与成本初始化。</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => void exportExcelTemplate()}><FileSpreadsheetIcon className="size-3.5" />导出 Excel 模板</Button>
          <Button size="sm" onClick={() => setImportOpen(true)}><UploadIcon className="size-3.5" />导入 Excel</Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2.5">
        <div className="relative min-w-48 flex-1">
          <SearchIcon className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={searchRef}
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="搜索编码、名称、规格、库位、备注…"
            className="h-8 pl-8"
          />
        </div>

        <Select
          value={itemFilters.type ?? 'all'}
          onValueChange={(value) => setItemFilters({ type: value as ItemType | 'all' })}
        >
          <SelectTrigger className="h-8 w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部类型</SelectItem>
            {ITEM_TYPES.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={itemFilters.stockFilter ?? 'all'}
          onValueChange={(value) => setItemFilters({ stockFilter: value as never })}
        >
          <SelectTrigger className="h-8 w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STOCK_FILTERS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={itemFilters.supplierIds?.[0] ?? 'all'}
          onValueChange={(value) => setItemFilters({ supplierIds: value === 'all' ? [] : [value] })}
        >
          <SelectTrigger className="h-8 w-36">
            <SelectValue placeholder="供应商" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">所有供应商</SelectItem>
            {(suppliers ?? []).map((supplier) => (
              <SelectItem key={supplier.id} value={supplier.id}>
                {supplier.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={itemFilters.locations?.[0] ?? 'all'}
          onValueChange={(value) => setItemFilters({ locations: value === 'all' ? [] : [value] })}
        >
          <SelectTrigger className="h-8 w-32">
            <SelectValue placeholder="库位" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">所有库位</SelectItem>
            {(locations ?? []).map((location) => (
              <SelectItem key={location} value={location}>
                {location}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={itemFilters.sort ?? 'code'} onValueChange={(value) => setItemFilters({ sort: value as never })}>
          <SelectTrigger className="h-8 w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SORTS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                排序： {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {filtered && (
          <Button variant="ghost" size="sm" className="h-8 gap-1 text-xs" onClick={() => { setSearchText(''); resetItemFilters() }}>
            <XIcon className="size-3" />
            清除
          </Button>
        )}

        <Button
          variant="outline"
          size="sm"
          className="ml-auto h-8 gap-1.5"
          onClick={() => void window.api.items.exportCsv()}
        >
          <DownloadIcon className="size-3.5" />
          导出 CSV
        </Button>
      </div>

      {!!categories.length && <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2 text-sm">
        <span>批量分类</span>
        <select className="rounded border bg-background px-2 py-1" value={categoryIndex}
          onChange={e => { setCategoryIndex(e.target.value); setBulkConfirmed(false) }}>
          <option value="">选择原类别</option>
          {categories.map((c, i) => <option key={i} value={i}>{c || '原类别为空'}</option>)}
        </select>
        <select className="rounded border bg-background px-2 py-1" value={bulkType}
          onChange={e => { setBulkType(e.target.value as ItemType | ''); setBulkConfirmed(false) }}>
          <option value="">选择类型</option>
          {ITEM_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
        <label><input type="checkbox" checked={bulkConfirmed} onChange={e => setBulkConfirmed(e.target.checked)} /> 确认更新该类别待分类物料</label>
        <Button size="sm" disabled={!bulkConfirmed || categoryIndex === '' || !bulkType} onClick={() => void classify()}>应用</Button>
      </div>}
      {bulkMessage && <p className="px-4 py-1 text-sm">{bulkMessage}</p>}

      <div className="flex items-center justify-between px-4 py-1.5 text-xs text-muted-foreground">
        <span>
          {data ? pluralise(data.total, 'item') : '…'}
          {itemFilters.scope === 'archived' && ' · archived'}
        </span>
        <button
          className="underline-offset-2 hover:underline"
          onClick={() => setItemFilters({ scope: itemFilters.scope === 'archived' ? 'active' : 'archived' })}
        >
          {itemFilters.scope === 'archived' ? "显示启用" : "显示归档"}
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {isLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            icon={BoxesIcon}
            title={filtered ? "没有符合筛选条件的记录" : "暂无物料"}
            description={
              filtered
                ? "请清除筛选或扩大搜索范围。"
                : "请先添加原材料和成品。"
            }
            action={
              filtered ? (
                <Button variant="outline" onClick={() => { setSearchText(''); resetItemFilters() }}>
                  清除筛选
                </Button>
              ) : (
                <Button onClick={() => openItemForm()}>添加物料</Button>
              )
            }
          />
        ) : (
          <Table className={cn(isPlaceholderData && 'opacity-60')}>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10" />
                <TableHead className="w-28">编码</TableHead>
                <TableHead>名称</TableHead>
                <TableHead>规格型号</TableHead>
                <TableHead className="w-14">类型</TableHead>
                <TableHead className="w-36 text-right">库存</TableHead>
                <TableHead className="text-right">平均成本</TableHead>
                <TableHead className="text-right">库存金额</TableHead>
                <TableHead className="w-20 text-right">补货</TableHead>
                <TableHead className="w-28">库位</TableHead>
                <TableHead className="w-36">供应商</TableHead>
                <TableHead className="w-24 text-right">净重</TableHead>
                <TableHead className="w-16 text-right">每箱</TableHead>
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => (
                <TableRow
                  key={item.id}
                  className="cursor-pointer"
                  onClick={() => setOpenItem(item.id)}
                >
                  <TableCell>
                    <ItemThumb src={item.photoThumb} alt={item.code} />
                  </TableCell>
                  <TableCell>
                    <ItemCode code={item.code} />
                  </TableCell>
                  <TableCell className="max-w-48 truncate">
                    {item.name}
                    {item.archivedAt && (
                      <Badge variant="muted" className="ml-2 h-4 px-1 text-[10px]">
                        已归档
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    {item.specification || '—'}
                  </TableCell>
                  <TableCell>
                    {item.categoryPending ? <Badge variant="warning">待分类</Badge> : <ItemTypeBadge type={item.type} />}
                  </TableCell>
                  <TableCell className="text-right">
                    <StockCell
                      currentStock={item.currentStock}
                      committed={item.committed}
                      freeStock={item.freeStock}
                      unit={item.unit}
                      reorderLevel={item.reorderLevel}
                      belowReorder={item.belowReorder}
                    />
                  </TableCell>
                  <TableCell className="text-right text-xs tabular-nums">
                    {item.costStatus === 'pending' ? '待初始化' : costText(item.averageCostMicros, 6)}
                  </TableCell>
                  <TableCell className="text-right text-xs tabular-nums">
                    {item.costStatus === 'pending' ? '待初始化' : costText(item.inventoryValueMinor, 2)}
                  </TableCell>
                  <TableCell className="text-right text-xs tabular-nums text-muted-foreground">
                    {item.reorderLevel > 0 ? formatQty(item.reorderLevel) : '—'}
                  </TableCell>
                  <TableCell className="text-xs">
                    {item.location || item.rack ? (
                      <span className="inline-flex items-center gap-1 text-muted-foreground">
                        <MapPinIcon className="size-3 shrink-0" />
                        <span className="truncate">{[item.location, item.rack].filter(Boolean).join(' / ')}</span>
                      </span>
                    ) : (
                      <span className="text-muted-foreground/50">—</span>
                    )}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {item.supplierName ? (
                      <span className="flex items-center gap-1.5">
                        <span className="truncate">{item.supplierName}</span>
                        {item.supplierCount > 1 && (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Badge variant="muted" className="h-4 shrink-0 px-1 text-[10px]">
                                +{item.supplierCount - 1}
                              </Badge>
                            </TooltipTrigger>
                            <TooltipContent className="text-xs">
                              已记录 {item.supplierCount - 1} 家备选供应商
                            </TooltipContent>
                          </Tooltip>
                        )}
                      </span>
                    ) : (
                      <span className="text-muted-foreground/50">无</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right text-xs tabular-nums text-muted-foreground">
                    {formatWeight(item.netWeight)}
                  </TableCell>
                  <TableCell className="text-right text-xs tabular-nums text-muted-foreground">
                    {item.quantityPacked != null ? formatQty(item.quantityPacked) : '—'}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-7"
                            onClick={() => openMoveForm({ itemId: item.id })}
                          >
                            <ArrowDownUpIcon className="size-3.5" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>记录库存变动</TooltipContent>
                      </Tooltip>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button variant="ghost" size="icon" className="size-7" onClick={() => openItemForm(item.id)}>
                            <PencilIcon className="size-3.5" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>编辑</TooltipContent>
                      </Tooltip>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>

      <div className="flex items-center gap-3 border-t px-4 py-2.5 text-sm">
        <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage((value) => Math.max(0, value - 1))}>上一页</Button>
        <span className="text-muted-foreground">第 {Math.min(page + 1, pages)} / {pages} 页 · 每页 50 条</span>
        <Button variant="outline" size="sm" disabled={page + 1 >= pages} onClick={() => setPage((value) => value + 1)}>下一页</Button>
      </div>

      <ItemDetailSheet itemId={openItemId} onClose={() => setOpenItem(null)} />
      <ItemImportDialog open={importOpen} onClose={() => setImportOpen(false)} />
    </div>
  )
}
