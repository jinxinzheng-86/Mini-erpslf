import { useState } from 'react'
import {
  AlertTriangleIcon,
  BanIcon,
  CheckCircle2Icon,
  DownloadIcon,
  FactoryIcon,
  HistoryIcon,
  MapPinIcon,
  PackageIcon,
  PencilIcon,
  PlayIcon,
  RefreshCwIcon,
  ScaleIcon,
  TruckIcon
} from 'lucide-react'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { Checkbox } from '@/components/ui/checkbox'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { BoxCount, ItemCode, OrderStatusBadge, ShortageCell } from '@/components/stock-bits'
import { qk } from '@/lib/query-keys'
import { formatDate, formatDateTime, formatQty, formatWeight, pluralise } from '@/lib/format'
import {
  useAppMutation,
  useOrder,
  usePacking,
  usePickList,
  usePlan,
  usePlanHistory,
  useWeight
} from '@/hooks/use-data'
import { useUiStore } from '@/store/ui'
import { cn } from '@/lib/utils'
import type { OrderStatus } from '@shared/types'

/**
 * One order, everything about it.
 *
 * This replaces the workbook's `ProcessOrder` macro and the shared Material_Planning
 * sheet it wrote to. The plan lives with the order, so planning a second order no
 * longer destroys the first one's answer, and "issue all available" writes the ledger
 * entries that used to be typed in by hand.
 */
export function OrderDetailSheet({
  orderId,
  onClose
}: {
  orderId: string | null
  onClose: () => void
}): React.JSX.Element {
  const { data: order, isLoading } = useOrder(orderId)
  const { data: plan } = usePlan(orderId)
  const { data: packing } = usePacking(orderId)
  const { data: weight } = useWeight(orderId)
  const { data: pickList } = usePickList(orderId)
  const { data: history } = usePlanHistory(orderId)
  const { openOrderForm } = useUiStore()

  const [selected, setSelected] = useState<string[]>([])
  const [produceQty, setProduceQty] = useState('')

  const invalidateAll = [
    qk.ordersRoot,
    qk.plansRoot,
    qk.itemsRoot,
    qk.movesRoot,
    qk.purchasing,
    qk.stats,
    qk.locationSummaries
  ]

  const runPlan = useAppMutation((id: string) => window.api.orders.plan(id), {
    invalidate: invalidateAll,
    successMessage: (result) => {
      if (!result.plan) return null
      const short = result.plan.lines.filter((l) => l.shortage > 0).length
      return short === 0
        ? `计划完成，全部${pluralise(result.plan.lines.length, 'component')}库存可满足`
        : `计划完成，${pluralise(short, 'component')}缺料`
    }
  })

  const issue = useAppMutation(
    ({ id, only }: { id: string; only?: string[] }) => window.api.orders.issueMaterial(id, only),
    {
      invalidate: invalidateAll,
      successMessage: (result) =>
        result.issued.length
          ? `已领用 ${pluralise(result.issued.length, 'component')}${result.short.length ? `，${result.short.length} 仍缺料` : ''}`
          : null,
      errorMessage: "无可领用库存",
      onSuccess: () => setSelected([])
    }
  )

  const book = useAppMutation(
    ({ id, qty }: { id: string; qty: number }) => window.api.orders.bookProduction(id, qty),
    {
      invalidate: invalidateAll,
      successMessage: "生产入库",
      onSuccess: (result) => {
        if (result.ok) setProduceQty('')
      }
    }
  )

  const setStatus = useAppMutation(
    ({ id, status }: { id: string; status: OrderStatus }) => window.api.orders.setStatus(id, status),
    { invalidate: invalidateAll, successMessage: "状态已更新" }
  )

  if (!orderId) return <Sheet open={false} onOpenChange={() => undefined} />

  const lines = plan?.lines ?? []
  const shortLines = lines.filter((l) => l.shortage > 0)
  const issuable = lines.filter((l) => l.qtyRequired - l.alreadyIssued > 0)
  const remaining = order ? order.qtyOrdered - order.producedQty : 0

  return (
    <Sheet open={!!orderId} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-3xl">
        {isLoading || !order ? (
          <div className="space-y-4 p-6">
            <Skeleton className="h-8 w-48" />
            <Skeleton className="h-32" />
            <Skeleton className="h-64" />
          </div>
        ) : (
          <>
            <SheetHeader className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="font-mono text-sm font-medium">订单 {order.orderNo}</span>
                <OrderStatusBadge status={order.status} />
              </div>
              <SheetTitle className="text-left text-lg">
                <ItemCode code={order.fgCode} className="text-base" />
                <span className="ml-2 font-normal text-muted-foreground">{order.fgName}</span>
              </SheetTitle>
              <p className="text-sm text-muted-foreground">
                {formatQty(order.qtyOrdered, order.fgUnit)}
                {order.customer ? ` · 用于 ${order.customer}` : ''}
                {' · ordered '}
                {formatDate(order.orderDate)}
                {order.dueDate ? ` · 交期 ${formatDate(order.dueDate)}` : ''}
              </p>
            </SheetHeader>

            <div className="space-y-4 px-4 pb-6">
              {/* --- actions --- */}
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  className="gap-1.5"
                  disabled={runPlan.isPending || order.status === 'cancelled'}
                  onClick={() => runPlan.mutate(order.id)}
                >
                  <RefreshCwIcon className={cn('size-3.5', runPlan.isPending && 'animate-spin')} />
                  {plan ? 'Re-plan' : "计划用料"}
                </Button>

                {!!issuable.length && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="gap-1.5"
                    disabled={issue.isPending}
                    onClick={() => issue.mutate({ id: order.id, only: selected.length ? selected : undefined })}
                  >
                    <PlayIcon className="size-3.5" />
                    {selected.length ? `领用 ${pluralise(selected.length, 'line')}` : "领用全部可用量"}
                  </Button>
                )}

                <Button size="sm" variant="ghost" className="gap-1.5" onClick={() => openOrderForm(order.id)}>
                  <PencilIcon className="size-3.5" />
                  编辑
                </Button>

                {/* Cancelling is the one status change that is a real decision rather
                    than a consequence, and it is what releases the stock this order
                    holds — so it stays as an explicit action. */}
                {order.status !== 'cancelled' && order.status !== 'completed' && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="gap-1.5 text-muted-foreground hover:text-destructive"
                    onClick={() => setStatus.mutate({ id: order.id, status: 'cancelled' })}
                  >
                    <BanIcon className="size-3.5" />
                    取消订单
                  </Button>
                )}
              </div>

              {/* --- packing and weight, from the item's own fields --- */}
              {(packing || weight) && (
                <div className="grid gap-3 sm:grid-cols-2">
                  {packing && (
                    <div className="rounded-lg border p-3">
                      <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                        <PackageIcon className="size-3.5" />
                        包装数量
                      </p>
                      <BoxCount
                        fullBoxes={packing.finished.fullBoxes}
                        loose={packing.finished.loose}
                        totalBoxes={packing.finished.totalBoxes}
                        unit={packing.finished.unit}
                      />
                      {packing.finished.boxDetails && (
                        <p className="mt-1 text-[11px] text-muted-foreground">{packing.finished.boxDetails}</p>
                      )}
                      {packing.gaps.length > 0 && (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <p className="mt-1.5 cursor-help text-[11px] text-amber-600">
                              {pluralise(packing.gaps.length, 'field')} 缺失
                            </p>
                          </TooltipTrigger>
                          <TooltipContent className="max-w-xs">
                            <ul className="space-y-0.5 text-xs">
                              {packing.gaps.map((gap) => (
                                <li key={gap}>· {gap}</li>
                              ))}
                            </ul>
                          </TooltipContent>
                        </Tooltip>
                      )}
                    </div>
                  )}

                  {weight && (
                    <div className="rounded-lg border p-3">
                      <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                        <ScaleIcon className="size-3.5" />
                        重量
                      </p>
                      <div className="space-y-0.5 text-sm">
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">成品毛重</span>
                          <span className="tabular-nums">{formatWeight(weight.finishedGross)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">待领用物料</span>
                          <span className="tabular-nums">{formatWeight(weight.materialNet)}</span>
                        </div>
                      </div>
                      {weight.missingWeightCodes.length > 0 && (
                        <p className="mt-1.5 text-[11px] text-muted-foreground">
                          部分物料未设重量 {weight.missingWeightCodes.slice(0, 3).join(', ')}
                          {weight.missingWeightCodes.length > 3 ? ` +${weight.missingWeightCodes.length - 3}` : ''}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* --- booking production --- */}
              {order.status !== 'cancelled' && remaining > 0 && order.issuedLines > 0 && (
                <div className="flex flex-wrap items-end gap-2 rounded-lg border bg-muted/40 p-3">
                  <div className="space-y-1.5">
                    <Label className="flex items-center gap-1.5 text-xs">
                      <FactoryIcon className="size-3.5" />
                      成品入库
                    </Label>
                    <Input
                      className="h-8 w-28"
                      value={produceQty}
                      onChange={(e) => setProduceQty(e.target.value)}
                      placeholder={String(remaining)}
                      inputMode="decimal"
                    />
                  </div>
                  <Button
                    size="sm"
                    className="h-8"
                    disabled={book.isPending}
                    onClick={() => book.mutate({ id: order.id, qty: Number(produceQty) || remaining })}
                  >
                    入库 {formatQty(Number(produceQty) || remaining, order.fgUnit)}
                  </Button>
                  <p className="text-[11px] text-muted-foreground">
                    {formatQty(order.producedQty)} 共 {formatQty(order.qtyOrdered)} 已完成 · {formatQty(remaining)} 剩余
                  </p>
                </div>
              )}

              {order.status === 'completed' && (
                <p className="flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/5 px-3 py-2 text-sm text-emerald-600">
                  <CheckCircle2Icon className="size-4" />
                  全部 {formatQty(order.qtyOrdered, order.fgUnit)} 已完成并入库。
                </p>
              )}

              <Separator />

              {!plan ? (
                <div className="rounded-lg border border-dashed p-6 text-center">
                  <p className="text-sm text-muted-foreground">
                    此订单尚未计划。计划将展开 {order.fgCode}的物料清单，按{' '}
                    {formatQty(order.qtyOrdered)} 计算采购需求。
                  </p>
                  <Button className="mt-3 gap-1.5" size="sm" onClick={() => runPlan.mutate(order.id)}>
                    <RefreshCwIcon className="size-3.5" />
                    计划用料
                  </Button>
                </div>
              ) : (
                <Tabs defaultValue="plan">
                  <TabsList className="w-full">
                    <TabsTrigger value="plan" className="flex-1 text-xs">
                      计划（{lines.length})
                    </TabsTrigger>
                    <TabsTrigger value="pick" className="flex-1 text-xs">
                      拣料清单
                    </TabsTrigger>
                    <TabsTrigger value="history" className="flex-1 text-xs">
                      历史（{history?.length ?? 0})
                    </TabsTrigger>
                  </TabsList>

                  {/* ---------------------- the plan ---------------------- */}
                  <TabsContent value="plan" className="mt-3 space-y-2">
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span>
                        已计划 {formatDateTime(plan.createdAt)}
                        {shortLines.length > 0 && (
                          <span className="ml-2 text-destructive">
                            · {pluralise(shortLines.length, 'line')} 缺料
                          </span>
                        )}
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-6 gap-1 text-xs"
                        onClick={() => void window.api.orders.exportPlanCsv(order.id)}
                      >
                        <DownloadIcon className="size-3" />
                        导出
                      </Button>
                    </div>

                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-8">
                            <Checkbox
                              checked={selected.length > 0 && selected.length === issuable.length}
                              onCheckedChange={(checked) =>
                                setSelected(checked ? issuable.map((l) => l.rmItemId) : [])
                              }
                              aria-label="选择全部可领用行"
                            />
                          </TableHead>
                          <TableHead className="w-24">编码</TableHead>
                          <TableHead>组件</TableHead>
                          <TableHead className="w-24 text-right">需求量</TableHead>
                          <TableHead className="w-20 text-right">已领用</TableHead>
                          <TableHead className="w-24 text-right">可用</TableHead>
                          <TableHead className="w-24 text-right">缺料</TableHead>
                          <TableHead className="w-28">供应商</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {lines.map((line) => {
                          const outstanding = line.qtyRequired - line.alreadyIssued
                          const done = outstanding <= 0
                          return (
                            <TableRow key={line.id} className={cn(done && 'opacity-50')}>
                              <TableCell>
                                {!done && (
                                  <Checkbox
                                    checked={selected.includes(line.rmItemId)}
                                    onCheckedChange={(checked) =>
                                      setSelected((prev) =>
                                        checked ? [...prev, line.rmItemId] : prev.filter((id) => id !== line.rmItemId)
                                      )
                                    }
                                    aria-label={`选择 ${line.rmCode}`}
                                  />
                                )}
                              </TableCell>
                              <TableCell>
                                <span className="flex items-center gap-1.5">
                                  <span style={{ paddingLeft: `${(line.depth - 1) * 8}px` }}>
                                    <ItemCode code={line.rmCode} />
                                  </span>
                                  {line.depth > 1 && (
                                    <Badge variant="muted" className="h-3.5 px-1 text-[9px]">
                                      L{line.depth}
                                    </Badge>
                                  )}
                                </span>
                              </TableCell>
                              <TableCell className="max-w-40 truncate">{line.rmName}</TableCell>
                              <TableCell className="text-right tabular-nums">
                                {formatQty(line.qtyRequired, line.rmUnit)}
                              </TableCell>
                              <TableCell className="text-right text-xs tabular-nums text-muted-foreground">
                                {line.alreadyIssued > 0 ? formatQty(line.alreadyIssued) : '—'}
                              </TableCell>
                              <TableCell className="text-right">
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <span
                                      className={cn(
                                        'tabular-nums',
                                        line.currentFreeStock !== line.stockAvailable && 'underline decoration-dotted'
                                      )}
                                    >
                                      {formatQty(line.stockAvailable)}
                                    </span>
                                  </TooltipTrigger>
                                  <TooltipContent className="max-w-xs text-xs">
                                    计划时的可用库存。当前： {formatQty(line.currentFreeStock, line.rmUnit)}.
                                    {line.currentFreeStock !== line.stockAvailable &&
                    ' 请重新计划以使用当前数量。'}
                                  </TooltipContent>
                                </Tooltip>
                              </TableCell>
                              <TableCell className="text-right">
                                <ShortageCell shortage={line.shortage} unit={line.rmUnit} />
                              </TableCell>
                              <TableCell className="max-w-28 truncate text-xs text-muted-foreground">
                                {line.supplierName ? (
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <span className="inline-flex items-center gap-1">
                                        <TruckIcon className="size-3" />
                                        {line.supplierName}
                                      </span>
                                    </TooltipTrigger>
                                    <TooltipContent className="text-xs">
                                      {line.supplierContact ?? line.supplierPhone ?? "未记录联系人"}
                                      {line.supplierLeadTimeDays != null && ` · ${line.supplierLeadTimeDays} 天交货周期`}
                                    </TooltipContent>
                                  </Tooltip>
                                ) : (
                                  '—'
                                )}
                              </TableCell>
                            </TableRow>
                          )
                        })}
                      </TableBody>
                    </Table>

                    {shortLines.length > 0 && (
                      <p className="flex items-start gap-1.5 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                        <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
                        <span>
                          {pluralise(shortLines.length, 'component')} 可用库存不足，采购计划按供应商汇总缺料。
                        </span>
                      </p>
                    )}
                  </TabsContent>

                  {/* -------------------- the pick list -------------------- */}
                  <TabsContent value="pick" className="mt-3 space-y-3">
                    {!pickList || pickList.totalLines === 0 ? (
                      <p className="py-6 text-center text-sm text-muted-foreground">
                        全部组件已领用。
                      </p>
                    ) : (
                      <>
                        <div className="flex items-center justify-between text-xs text-muted-foreground">
                          <span>
                            {pluralise(pickList.totalLines, 'line')} 分布于 {pluralise(pickList.stops.length, 'location')}
                          </span>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-6 gap-1 text-xs"
                            onClick={() => void window.api.orders.exportPickListCsv(order.id)}
                          >
                            <DownloadIcon className="size-3" />
                            打印清单
                          </Button>
                        </div>

                        {pickList.stops.map((stop) => (
                          <div key={stop.location} className="rounded-lg border">
                            <div className="flex items-center gap-1.5 border-b bg-muted/40 px-3 py-1.5 text-sm font-medium">
                              <MapPinIcon className="size-3.5 text-muted-foreground" />
                              {stop.location}
                              <Badge variant="muted" className="h-4 px-1 text-[10px]">
                                {stop.lineCount}
                              </Badge>
                            </div>
                            <div className="divide-y">
                              {stop.lines.map((line) => (
                                <div key={line.itemId} className="flex items-center justify-between px-3 py-1.5 text-sm">
                                  <span className="flex min-w-0 items-center gap-2">
                                    <ItemCode code={line.code} />
                                    <span className="truncate text-muted-foreground">{line.name}</span>
                                  </span>
                                  <span className="shrink-0 text-right">
                                    <span className="font-medium tabular-nums">{formatQty(line.qtyToPick, line.unit)}</span>
                                    {line.shortfall > 0 && (
                                      <span className="ml-2 text-xs text-destructive">
                                        仅 {formatQty(line.onHand)} 现存
                                      </span>
                                    )}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        ))}

                        {pickList.unlocated.length > 0 && (
                          <div className="rounded-lg border border-dashed">
                            <div className="border-b bg-muted/40 px-3 py-1.5 text-sm font-medium text-muted-foreground">
                              未设库位
                            </div>
                            <div className="divide-y">
                              {pickList.unlocated.map((line) => (
                                <div key={line.itemId} className="flex items-center justify-between px-3 py-1.5 text-sm">
                                  <span className="flex min-w-0 items-center gap-2">
                                    <ItemCode code={line.code} />
                                    <span className="truncate text-muted-foreground">{line.name}</span>
                                  </span>
                                  <span className="shrink-0 font-medium tabular-nums">
                                    {formatQty(line.qtyToPick, line.unit)}
                                  </span>
                                </div>
                              ))}
                            </div>
                            <p className="px-3 py-1.5 text-[11px] text-muted-foreground">
                              设置库位后将合并到对应拣料位置。
                            </p>
                          </div>
                        )}
                      </>
                    )}
                  </TabsContent>

                  {/* ---------------------- plan history ---------------------- */}
                  <TabsContent value="history" className="mt-3 space-y-2">
                    <p className="text-xs text-muted-foreground">
                      此订单的历次计划记录。
                    </p>
                    {(history ?? []).map((entry, index) => (
                      <div
                        key={entry.id}
                        className={cn(
                          'flex items-center justify-between rounded-md border px-3 py-2 text-sm',
                          entry.supersededAt && 'opacity-60'
                        )}
                      >
                        <div className="flex items-center gap-2">
                          <HistoryIcon className="size-3.5 text-muted-foreground" />
                          <div>
                            <p className="font-medium">
                              {formatDateTime(entry.createdAt)}
                              {index === 0 && !entry.supersededAt && (
                                <Badge variant="success" className="ml-2 h-4 px-1 text-[10px]">
                                  当前
                                </Badge>
                              )}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              {pluralise(entry.lineCount, 'component')}
                              {entry.totalShortage > 0 ? ` · ${formatQty(entry.totalShortage)} 总缺料` : ' · 库存充足'}
                            </p>
                          </div>
                        </div>
                        {entry.supersededAt && (
                          <span className="text-[11px] text-muted-foreground">
                            已被替代于 {formatDate(entry.supersededAt)}
                          </span>
                        )}
                      </div>
                    ))}
                  </TabsContent>
                </Tabs>
              )}

              {order.notes && (
                <div className="rounded-md bg-muted/40 p-2.5 text-sm">
                  <p className="mb-1 text-[11px] text-muted-foreground">备注</p>
                  <p className="whitespace-pre-wrap">{order.notes}</p>
                </div>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
