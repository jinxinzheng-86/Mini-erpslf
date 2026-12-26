import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { PlusIcon, SearchIcon } from 'lucide-react'
import type { DocumentKind, DocumentQuery, DocumentStatus } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { PageContainer, PageHeader, SectionCard } from '@/components/page-layout'
import { DocumentDetailSheet } from '@/features/document-detail-sheet'
import { DocumentStatusBadge } from '@/features/document-status-badge'
import { useDebouncedValue } from '@/hooks/use-debounce'
import { useDocuments } from '@/hooks/use-data'
import { usePageLoadTiming } from '@/hooks/use-perf'
import { documentTypeLabel, formatMoneyMinor, toDateInput } from '@/lib/format'
import { useUiStore } from '@/store/ui'

const PAGE_SIZE = 50
type Scope = 'all' | DocumentKind

interface Selected {
  kind: DocumentKind
  id: string
}

function DocumentsView({ scope }: { scope: Scope }): React.JSX.Element {
  const [params] = useSearchParams()
  const { openMoveForm } = useUiStore()
  const requestKind = params.get('kind')
  const [kindFilter, setKindFilter] = useState<'all' | DocumentKind>(
    scope === 'all' && (requestKind === 'purchase' || requestKind === 'issue') ? requestKind : scope
  )
  const [statusFilter, setStatusFilter] = useState<'all' | DocumentStatus>('all')
  const [search, setSearch] = useState(params.get('q') ?? '')
  const debouncedSearch = useDebouncedValue(search, 250).trim()
  const [page, setPage] = useState(0)
  const [selected, setSelected] = useState<Selected | null>(null)
  useEffect(() => { setPage(0) }, [debouncedSearch, kindFilter, statusFilter, scope])

  const query: DocumentQuery = {
    kind: scope === 'all' ? kindFilter : scope,
    status: statusFilter,
    search: debouncedSearch || undefined,
    limit: PAGE_SIZE,
    offset: page * PAGE_SIZE
  }
  const { data, isLoading, isPlaceholderData } = useDocuments(query)
  const timingName = scope === 'purchase' ? 'purchases' : scope === 'issue' ? 'sales' : 'documents'
  usePageLoadTiming(timingName, !isLoading && !!data, `rows=${data?.items.length ?? 0} total=${data?.total ?? 0}`)

  const title = scope === 'purchase' ? '采购入库' : scope === 'issue' ? '销售出库' : '单据管理'
  const description = scope === 'purchase'
    ? '采购入库单及入库成本记录。新建采购入库按确认时数量与采购单价更新库存和加权平均成本。'
    : scope === 'issue'
      ? '销售出库及其他普通出库单。出库按确认时加权平均成本结转，库存不足会被拒绝。'
      : '查看采购入库、销售出库与其他普通出库单据的明细、成本快照并追溯库存流水。'
  const total = data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <PageContainer>
      <PageHeader
        title={title}
        description={description}
        actions={scope === 'purchase'
          ? <Button onClick={() => openMoveForm({ direction: 'in' })}><PlusIcon className="size-4" />新建采购入库</Button>
          : scope === 'issue'
            ? <Button onClick={() => openMoveForm({ direction: 'out' })}><PlusIcon className="size-4" />新建销售出库</Button>
            : undefined}
      />
      <SectionCard
        title={scope === 'all' ? '全部业务单据' : '单据列表'}
        description={data ? `共 ${total.toLocaleString('zh-CN')} 张单据` : '正在加载…'}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-64">
              <SearchIcon className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input className="h-8 pl-8" placeholder="搜索单号、物料编码/名称、备注" value={search} onChange={(event) => setSearch(event.target.value)} />
            </div>
            {scope === 'all' && (
              <select aria-label="单据类型" className="h-8 rounded-md border bg-background px-2 text-sm" value={kindFilter} onChange={(event) => setKindFilter(event.target.value as 'all' | DocumentKind)}>
                <option value="all">全部类型</option>
                <option value="purchase">采购入库</option>
                <option value="issue">销售/普通出库</option>
              </select>
            )}
            <select aria-label="单据状态" className="h-8 rounded-md border bg-background px-2 text-sm" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as 'all' | DocumentStatus)}>
              <option value="all">全部状态</option>
              <option value="confirmed">已确认</option>
              <option value="draft">草稿</option>
            </select>
          </div>
        }
      >
        {isLoading && !data ? (
          <div className="space-y-2 p-4"><Skeleton className="h-10" /><Skeleton className="h-10" /><Skeleton className="h-10" /></div>
        ) : !data?.items.length ? (
          <div className="px-4 py-12 text-center text-sm text-muted-foreground">
            {search || statusFilter !== 'all' ? '没有符合条件的单据，请调整搜索或筛选。' : scope === 'purchase' ? '暂无采购入库单。请先到物料档案建立物料，再点击右上角新建采购入库。' : scope === 'issue' ? '暂无出库单。可点击右上角新建销售出库。' : '暂无业务单据。'}
          </div>
        ) : (
          <div className={`overflow-x-auto ${isPlaceholderData ? 'opacity-60' : ''}`}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-28">业务日期</TableHead>
                  <TableHead>单据编号</TableHead>
                  <TableHead className="w-28">类型</TableHead>
                  <TableHead className="w-24">状态</TableHead>
                  <TableHead className="w-24 text-right">明细</TableHead>
                  <TableHead className="w-36 text-right">金额</TableHead>
                  <TableHead>备注</TableHead>
                  <TableHead className="w-20 text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((doc) => (
                  <TableRow key={`${doc.kind}-${doc.id}`} className="cursor-pointer" onClick={() => setSelected({ kind: doc.kind, id: doc.id })}>
                    <TableCell className="text-muted-foreground">{toDateInput(doc.businessDate)}</TableCell>
                    <TableCell className="font-mono text-xs">{doc.documentNo}</TableCell>
                    <TableCell>{documentTypeLabel(doc)}</TableCell>
                    <TableCell><DocumentStatusBadge status={doc.status} /></TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">{doc.lineCount} 行</TableCell>
                    <TableCell className="text-right tabular-nums">{doc.status === 'confirmed' ? formatMoneyMinor(doc.amountMinor) : '—'}</TableCell>
                    <TableCell className="max-w-56 truncate text-muted-foreground">{doc.remarks || '—'}</TableCell>
                    <TableCell className="text-right"><Button variant="ghost" size="sm" className="h-7 text-xs" onClick={(event) => { event.stopPropagation(); setSelected({ kind: doc.kind, id: doc.id }) }}>详情</Button></TableCell>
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
      <DocumentDetailSheet kind={selected?.kind ?? null} id={selected?.id ?? null} onClose={() => setSelected(null)} />
    </PageContainer>
  )
}

export function PurchasePage(): React.JSX.Element { return <DocumentsView scope="purchase" /> }
export function SalesPage(): React.JSX.Element { return <DocumentsView scope="issue" /> }
export function DocumentsPage(): React.JSX.Element { return <DocumentsView scope="all" /> }
