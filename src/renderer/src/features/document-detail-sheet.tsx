import { useNavigate } from 'react-router-dom'
import { ExternalLinkIcon } from 'lucide-react'
import type { DocumentKind } from '@shared/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { DocumentStatusBadge } from '@/features/document-status-badge'
import { useDocument } from '@/hooks/use-data'
import { documentTypeLabel, formatMoneyMinor, formatScaledQty, formatUnitCostMicros, toDateInput } from '@/lib/format'
import { useUiStore } from '@/store/ui'

/** 只读单据详情，展示单据明细与当时保存的成本快照；不提供改删入口。 */
export function DocumentDetailSheet({ kind, id, onClose }: { kind: DocumentKind | null; id: string | null; onClose: () => void }): React.JSX.Element {
  const navigate = useNavigate()
  const { setMoveFilters } = useUiStore()
  const { data: detail, isLoading } = useDocument(kind, id)
  const doc = detail?.summary
  const showLedger = (): void => {
    if (!doc) return
    setMoveFilters({ search: doc.documentNo, direction: 'all', reasons: [], includeVoided: false, itemId: undefined, orderId: undefined, from: undefined, to: undefined })
    onClose()
    navigate('/ledger')
  }
  return (
    <Sheet open={!!kind && !!id} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-3xl">
        <SheetHeader className="space-y-1">
          <SheetTitle className="text-left">单据详情</SheetTitle>
        </SheetHeader>
        {isLoading ? (
          <div className="space-y-3 p-4"><Skeleton className="h-8 w-56" /><Skeleton className="h-20" /><Skeleton className="h-40" /></div>
        ) : !doc || !detail ? (
          <p className="p-6 text-sm text-muted-foreground">单据不存在或已被移除。</p>
        ) : (
          <div className="space-y-4 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-sm font-medium">{doc.documentNo}</span>
              <span className="text-sm text-muted-foreground">{documentTypeLabel(doc)}</span>
              <DocumentStatusBadge status={doc.status} />
            </div>
            <div className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-lg border p-3 text-sm sm:grid-cols-4">
              <div><p className="text-xs text-muted-foreground">业务日期</p><p>{toDateInput(doc.businessDate)}</p></div>
              <div><p className="text-xs text-muted-foreground">确认时间</p><p>{doc.confirmedAt ? new Date(doc.confirmedAt).toLocaleString('zh-CN') : '未确认'}</p></div>
              <div><p className="text-xs text-muted-foreground">单据金额</p><p className="tabular-nums">{doc.status === 'confirmed' ? formatMoneyMinor(doc.amountMinor) : '—'}</p></div>
              <div><p className="text-xs text-muted-foreground">明细行数</p><p>{doc.lineCount} 行</p></div>
              <div className="col-span-2 sm:col-span-4"><p className="text-xs text-muted-foreground">备注</p><p className="whitespace-pre-wrap">{doc.remarks || '—'}</p></div>
            </div>
            <div className="overflow-x-auto rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>物料</TableHead>
                    <TableHead className="text-right">数量</TableHead>
                    <TableHead className="text-right">单位成本</TableHead>
                    <TableHead className="text-right">金额</TableHead>
                    <TableHead>成本快照</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {detail.lines.map((line) => (
                    <TableRow key={line.id}>
                      <TableCell>
                        <p className="font-mono text-xs">{line.itemCode}</p>
                        <p className="text-xs text-muted-foreground">{line.itemName}</p>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{formatScaledQty(line.quantityScaled, line.itemUnit)}</TableCell>
                      <TableCell className="text-right tabular-nums">{line.unitCostMicros == null ? '—' : formatUnitCostMicros(line.unitCostMicros)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoneyMinor(line.amountMinor)}</TableCell>
                      <TableCell className="min-w-40 text-xs text-muted-foreground">
                        {line.moveId ? (
                          <>
                            <p>结存 {formatScaledQty(line.afterQuantityScaled)} · {formatMoneyMinor(line.afterValueMinor)}</p>
                            {line.reversedAt ? <Badge variant="destructive" className="mt-1">已冲销</Badge> : line.afterAverageMicros != null ? <p className="mt-1">成本 {formatUnitCostMicros(line.afterAverageMicros)}</p> : null}
                          </>
                        ) : '未确认，无库存影响'}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            {doc.status === 'draft' && <p className="text-xs text-muted-foreground">草稿尚未确认，不产生库存流水，也不改变库存余额。</p>}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={showLedger}><ExternalLinkIcon className="size-3.5" />在库存流水中查看此单</Button>
            </div>
            <p className="text-xs text-muted-foreground">已确认单据的明细、数量和成本快照不可直接修改或删除；错误通过库存流水的原成本冲销处理。</p>
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}
