import { PageContainer, PageHeader, MetricCard, SectionCard } from '@/components/page-layout'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Skeleton } from '@/components/ui/skeleton'
import { useInventoryReport, useOverview } from '@/hooks/use-data'
import { usePageLoadTiming } from '@/hooks/use-perf'
import { formatMoneyMinor, formatQty } from '@/lib/format'

const MOVEMENT_LABELS: Record<string, string> = {
  purchase: '采购入库',
  sale: '销售出库',
  other: '其他出库',
  issue: '订单领料（旧）',
  adjustment: '库存调整',
  return: '退回',
  reversal: '冲销',
  opening: '期初'
}

export function ReportsPage(): React.JSX.Element {
  const { data: overview, isLoading: overviewLoading } = useOverview()
  const { data: report, isLoading } = useInventoryReport()
  usePageLoadTiming('reports', !overviewLoading && !isLoading && !!overview && !!report)

  const pendingTypes = report?.byType.filter((row) => row.pendingCount > 0) ?? []
  return (
    <PageContainer>
      <PageHeader title="库存报表" description="库存金额、按物料类型的成本分布及已过账进出统计。金额仅汇总已确认成本。" />
      <div className="grid gap-3 sm:grid-cols-3">
        <MetricCard label="物料总数" value={overviewLoading ? '—' : overview?.itemCount.toLocaleString('zh-CN') ?? '—'} hint="启用中的物料档案" />
        <MetricCard label="库存总金额" value={overviewLoading ? '—' : formatMoneyMinor(overview?.inventoryValueMinor)} hint="已确认成本的库存价值" />
        <MetricCard label="成本待确认" value={overviewLoading ? '—' : overview?.pendingCostCount.toLocaleString('zh-CN') ?? '—'} hint="有库存但成本尚未初始化" />
      </div>

      <SectionCard title="库存金额与物料成本（按类型）" description="库存金额来自成本余额；平均成本按各物料库存金额 ÷ 数量计算。">
        {isLoading || !report ? <div className="space-y-2 p-4"><Skeleton className="h-9" /><Skeleton className="h-9" /></div> : report.byType.length === 0 ? (
          <p className="p-8 text-center text-sm text-muted-foreground">暂无物料，无法生成库存金额统计。</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader><TableRow><TableHead>物料类型</TableHead><TableHead className="text-right">物料种数</TableHead><TableHead className="text-right">库存金额</TableHead><TableHead className="text-right">成本待确认</TableHead></TableRow></TableHeader>
              <TableBody>
                {report.byType.map((row) => (
                  <TableRow key={row.type}>
                    <TableCell className="font-medium">{row.label}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.itemCount.toLocaleString('zh-CN')}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatMoneyMinor(row.valueMinor)}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.pendingCount > 0 ? `${row.pendingCount} 项` : '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        {pendingTypes.length > 0 && <p className="border-t px-4 py-2 text-xs text-amber-600">有 {pendingTypes.reduce((sum, row) => sum + row.pendingCount, 0)} 项物料的成本待初始化，其价值未计入库存金额；请到物料详情按依据确认成本。</p>}
      </SectionCard>

      <div className="grid gap-4 xl:grid-cols-2">
        <SectionCard title="进出统计" description="按已过账流水类型汇总，冲销以关联反向流水单独列示。">
          {isLoading || !report ? <div className="p-4"><Skeleton className="h-24" /></div> : report.movements.length === 0 ? (
            <p className="p-8 text-center text-sm text-muted-foreground">暂无库存流水。办理采购入库或销售出库后在此汇总。</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader><TableRow><TableHead>业务类型</TableHead><TableHead>方向</TableHead><TableHead className="text-right">流水笔数</TableHead><TableHead className="text-right">金额</TableHead></TableRow></TableHeader>
                <TableBody>
                  {report.movements.map((row) => (
                    <TableRow key={`${row.direction}-${row.category}`}>
                      <TableCell>{MOVEMENT_LABELS[row.category] ?? row.category}</TableCell>
                      <TableCell>{row.direction === 'in' ? '入库' : '出库'}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.count.toLocaleString('zh-CN')}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoneyMinor(row.amountMinor)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </SectionCard>

        <SectionCard title="高价值库存 TOP 10" description="按已知库存金额从高到低，便于优先核对重点物料。">
          {isLoading || !report ? <div className="p-4"><Skeleton className="h-24" /></div> : report.topValue.length === 0 ? (
            <p className="p-8 text-center text-sm text-muted-foreground">暂无已确认库存成本的物料。</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader><TableRow><TableHead>编码</TableHead><TableHead>名称</TableHead><TableHead className="text-right">库存</TableHead><TableHead className="text-right">库存金额</TableHead></TableRow></TableHeader>
                <TableBody>
                  {report.topValue.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell className="font-mono text-xs">{item.code}</TableCell>
                      <TableCell className="max-w-52 truncate">{item.name}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatQty(item.currentStock, item.unit)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoneyMinor(item.valueMinor)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </SectionCard>
      </div>
      <p className="text-xs text-muted-foreground">统计为当前账面数据：成本按确认顺序结转，业务日期仅作为单据日期，不用于重算历史成本。</p>
    </PageContainer>
  )
}
