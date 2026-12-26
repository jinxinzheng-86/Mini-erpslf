import { Link } from 'react-router-dom'
import { ArrowUpIcon, FactoryIcon, ShoppingCartIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { MetricCard, PageContainer, PageHeader, SectionCard } from '@/components/page-layout'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useOverview } from '@/hooks/use-data'
import { usePageLoadTiming } from '@/hooks/use-perf'
import { DOCUMENT_STATUS_LABELS, documentTypeLabel, formatDate, formatMoneyMinor } from '@/lib/format'

export function DashboardPage(): React.JSX.Element {
  const { data: overview, isLoading } = useOverview()
  usePageLoadTiming('dashboard', !isLoading && !!overview, `documents=${overview?.recentDocuments.length ?? 0}`)

  const warningHint = overview
    ? overview.belowReorderCount > 0 ? '低于或等于补货点的物料' : '暂无低于补货点的物料'
    : undefined
  const documentHint = overview
    ? overview.pendingDocumentCount > 0 ? '草稿状态的采购或销售单据' : '暂无待处理草稿单据'
    : undefined

  return (
    <PageContainer>
      <PageHeader
        title="库存总览"
        description="库存数量、金额与近期业务一览。常用业务从这里进入独立模块办理。"
        actions={
          <>
            <Button asChild>
              <Link to="/purchases"><ShoppingCartIcon className="size-4" />采购入库</Link>
            </Button>
            <Button asChild variant="outline">
              <Link to="/assembly"><FactoryIcon className="size-4" />组装生产</Link>
            </Button>
            <Button asChild variant="outline">
              <Link to="/sales"><ArrowUpIcon className="size-4" />销售出库</Link>
            </Button>
          </>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="物料总数" value={isLoading ? '—' : overview?.itemCount.toLocaleString('zh-CN') ?? '—'} hint="启用中的物料档案" />
        <MetricCard
          label="库存总金额"
          value={isLoading ? '—' : formatMoneyMinor(overview?.inventoryValueMinor)}
          hint={overview?.pendingCostCount ? `另有 ${overview.pendingCostCount} 项成本待确认，未计入金额` : '已按确认成本计价'}
        />
        <MetricCard label="库存预警" value={isLoading ? '—' : overview?.belowReorderCount.toLocaleString('zh-CN') ?? '—'} hint={warningHint} />
        <MetricCard label="待处理单据" value={isLoading ? '—' : overview?.pendingDocumentCount.toLocaleString('zh-CN') ?? '—'} hint={documentHint} />
      </div>

      {!!overview?.pendingCostCount && (
        <p className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-sm text-amber-700 dark:text-amber-400">
          {overview.pendingCostCount} 项有库存的物料成本待确认，请打开物料详情核实库存金额并录入成本依据。
        </p>
      )}

      <SectionCard
        title="最近业务"
        description="最近确认的采购入库、销售出库及其他普通出库单据。"
        actions={<Button asChild variant="ghost" size="sm"><Link to="/documents">查看全部单据</Link></Button>}
      >
        {isLoading ? (
          <div className="space-y-2 p-4"><Skeleton className="h-9" /><Skeleton className="h-9" /><Skeleton className="h-9" /></div>
        ) : !overview?.recentDocuments.length ? (
          <div className="px-4 py-10 text-center text-sm text-muted-foreground">
            暂无业务单据。请先到「物料档案」建立物料，再到「采购入库」办理入库。
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-28">日期</TableHead>
                  <TableHead>单据编号</TableHead>
                  <TableHead>类型</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead className="text-right">金额</TableHead>
                  <TableHead className="w-24 text-right">明细</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {overview.recentDocuments.map((doc) => (
                  <TableRow key={`${doc.kind}-${doc.id}`}>
                    <TableCell className="text-muted-foreground">{formatDate(doc.businessDate)}</TableCell>
                    <TableCell>
                      <Link
                        to={`/documents?kind=${doc.kind}&q=${encodeURIComponent(doc.documentNo)}`}
                        className="font-mono text-xs underline-offset-4 hover:underline"
                      >{doc.documentNo}</Link>
                    </TableCell>
                    <TableCell>{documentTypeLabel(doc)}</TableCell>
                    <TableCell>
                      <Badge variant={doc.status === 'confirmed' ? 'muted' : 'warning'}>{DOCUMENT_STATUS_LABELS[doc.status] ?? doc.status}</Badge>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{doc.status === 'confirmed' ? formatMoneyMinor(doc.amountMinor) : '—'}</TableCell>
                    <TableCell className="text-right text-muted-foreground">{doc.lineCount} 行</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </SectionCard>
    </PageContainer>
  )
}
