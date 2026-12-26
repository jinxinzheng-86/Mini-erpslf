import { useEffect, useState } from 'react'
import { ArrowDownUpIcon, BanIcon, DownloadIcon, ScrollTextIcon, SearchIcon } from 'lucide-react'
import type { MoveDirection } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState } from '@/components/ui/empty-state'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { DirectionIcon, ItemCode } from '@/components/stock-bits'
import { formatDate, formatQty, MOVE_REASON_LABELS, pluralise } from '@/lib/format'
import { useAppMutation, useMoves } from '@/hooks/use-data'
import { useUiStore } from '@/store/ui'
import { cn } from '@/lib/utils'
import { usePageLoadTiming } from '@/hooks/use-perf'
import { useDebouncedValue } from '@/hooks/use-debounce'

/**
 * The Material_Log sheet — the ledger everything else is derived from.
 *
 * The one rule that makes it a register rather than a list: entries are never edited or
 * deleted, only voided with a reason. A voided row stays visible, struck through, and
 * stops counting toward stock.
 */
export function LedgerPage(): React.JSX.Element {
  const { moveFilters, setMoveFilters, openMoveForm } = useUiStore()
  const [searchText, setSearchText] = useState(moveFilters.search ?? '')
  const debouncedSearch = useDebouncedValue(searchText, 250)
  useEffect(() => {
    if ((moveFilters.search ?? '') !== debouncedSearch) setMoveFilters({ search: debouncedSearch })
  }, [debouncedSearch, moveFilters.search, setMoveFilters])
  const { data, isLoading, isPlaceholderData } = useMoves(moveFilters)
  usePageLoadTiming('ledger', !isLoading && !!data, `rows=${data?.items.length ?? 0} total=${data?.total ?? 0}`)
  const [voidTarget, setVoidTarget] = useState<{ id: string; label: string } | null>(null)
  const [voidReason, setVoidReason] = useState('')

  const voidMove = useAppMutation(
    ({ id, reason }: { id: string; reason: string }) => window.api.moves.void(id, reason),
    {
      successMessage: '冲销已确认',
      onSuccess: (result) => {
        if (result.ok) {
          setVoidTarget(null)
          setVoidReason('')
        }
      }
    }
  )

  const moves = data?.items ?? []

  return (
    <div className="flex h-full flex-col">
      <div className="px-4 pb-3 pt-5">
        <h1 className="text-2xl font-semibold tracking-tight">库存流水</h1>
        <p className="mt-1 text-sm text-muted-foreground">每笔库存业务的数量与成本变化记录，按确认顺序保存成本快照；错误记录通过冲销保留历史。</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2.5">
        <div className="relative min-w-48 flex-1">
          <SearchIcon className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="搜索物料、参考编号、订单、备注…"
            className="h-8 pl-8"
          />
        </div>

        <Select
          value={moveFilters.direction ?? 'all'}
          onValueChange={(value) => setMoveFilters({ direction: value as MoveDirection | 'all' })}
        >
          <SelectTrigger className="h-8 w-32">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部方向</SelectItem>
            <SelectItem value="in">仅入库</SelectItem>
            <SelectItem value="out">仅出库</SelectItem>
          </SelectContent>
        </Select>

        <Select
          value={moveFilters.reasons?.[0] ?? 'all'}
          onValueChange={(value) => setMoveFilters({ reasons: value === 'all' ? [] : [value as never] })}
        >
          <SelectTrigger className="h-8 w-44">
            <SelectValue placeholder="所有原因" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">所有原因</SelectItem>
            {Object.entries(MOVE_REASON_LABELS).map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <div className="flex items-center gap-1.5 pl-1">
          <Switch
            id="voided"
            checked={!!moveFilters.includeVoided}
            onCheckedChange={(checked) => setMoveFilters({ includeVoided: checked })}
          />
          <Label htmlFor="voided" className="text-xs text-muted-foreground">
            显示作废记录
          </Label>
        </div>

        <div className="ml-auto flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            className="h-8 gap-1.5"
            onClick={() => void window.api.moves.exportCsv(moveFilters)}
          >
            <DownloadIcon className="size-3.5" />
            导出
          </Button>
          <Button size="sm" className="h-8 gap-1.5" onClick={() => openMoveForm()}>
            <ArrowDownUpIcon className="size-3.5" />
            记录库存变动
          </Button>
        </div>
      </div>

      <div className="px-4 py-1.5 text-xs text-muted-foreground">
        {data ? pluralise(data.total, 'entry', 'entries') : '…'}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {isLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-9" />
            ))}
          </div>
        ) : moves.length === 0 ? (
          <EmptyState
            icon={ScrollTextIcon}
            title={moveFilters.search ? "无匹配结果" : "流水为空"}
            description="入库、出库和调整均记录在此，库存由流水计算。"
            action={<Button onClick={() => openMoveForm()}>记录首次库存变动</Button>}
          />
        ) : (
          <Table className={cn(isPlaceholderData && 'opacity-60')}>
            <TableHeader>
              <TableRow>
                <TableHead className="w-24">日期</TableHead>
                <TableHead className="w-8" />
                <TableHead className="w-24">物料</TableHead>
                <TableHead>名称</TableHead>
                <TableHead className="w-24 text-right">数量</TableHead>
                <TableHead className="text-right">金额</TableHead>
                <TableHead className="w-36">原因</TableHead>
                <TableHead className="w-24">参考编号</TableHead>
                <TableHead>备注</TableHead>
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {moves.map((move) => (
                <TableRow key={move.id} className={cn((move.voidedAt || move.reversedAt) && 'opacity-60')}>
                  <TableCell className="text-xs text-muted-foreground">{formatDate(move.movedAt)}</TableCell>
                  <TableCell>
                    <DirectionIcon direction={move.direction} />
                  </TableCell>
                  <TableCell>
                    <ItemCode code={move.itemCode} />
                  </TableCell>
                  <TableCell className="max-w-40 truncate">{move.itemName}</TableCell>
                  <TableCell
                    className={cn('text-right font-medium tabular-nums', (move.voidedAt || move.reversedAt) && 'line-through')}
                  >
                    {formatQty(move.qty, move.itemUnit)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {move.amountMinor == null ? '未知' : `¥${(move.amountMinor / 100).toFixed(2)}`}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {move.reversalOfId ? '冲销' : (MOVE_REASON_LABELS[move.reason] ?? move.reason)}
                  </TableCell>
                  <TableCell className="text-xs">
                    {move.orderNo ? (
                      <Badge variant="muted" className="h-4 px-1 font-mono text-[10px]">
                        {move.orderNo}
                      </Badge>
                    ) : move.referenceNo ? (
                      <span className="text-muted-foreground">{move.referenceNo}</span>
                    ) : (
                      <span className="text-muted-foreground/50">—</span>
                    )}
                  </TableCell>
                  <TableCell className="max-w-56 truncate text-xs text-muted-foreground">
                    {move.voidedAt ? (
                      <span className="text-destructive">作废原因： {move.voidedReason}</span>
                    ) : move.reversedAt ? (
                      <span className="text-destructive">已冲销 · 原记录保留</span>
                    ) : move.reversalOfId ? (
                      <span>关联反向流水</span>
                    ) : (
                      (move.remarks ?? '—')
                    )}
                  </TableCell>
                  <TableCell>
                    {!move.voidedAt && !move.reversedAt && !move.reversalOfId && move.costStatus === 'known' && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-7 text-muted-foreground hover:text-destructive"
                            onClick={() =>
                              setVoidTarget({
                                id: move.id,
                                label: `${move.direction === 'in' ? "入库" : "出库"} ${formatQty(move.qty, move.itemUnit)} / ${move.itemCode}`
                              })
                            }
                          >
                            <BanIcon className="size-3.5" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>冲销此流水</TooltipContent>
                      </Tooltip>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>

      <AlertDialog open={!!voidTarget} onOpenChange={(open) => !open && setVoidTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>冲销此流水?</AlertDialogTitle>
            <AlertDialogDescription>
              {voidTarget?.label}。系统将按原成本生成关联反向流水，原记录保留。请输入冲销原因。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="voidReason">原因</Label>
            <Input
              id="voidReason"
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              placeholder="重复录入"
              autoFocus
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setVoidReason('')}>取消</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={!voidReason.trim() || voidMove.isPending}
              onClick={() => voidTarget && voidMove.mutate({ id: voidTarget.id, reason: voidReason })}
            >
              确认冲销
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
