import { useState } from 'react'
import { CostInitialization } from './cost-initialization'
import { Area, AreaChart, ResponsiveContainer, Tooltip as ChartTooltip, YAxis } from 'recharts'
import {
  ArchiveIcon,
  ArrowDownUpIcon,
  BoxIcon,
  MapPinIcon,
  PackageIcon,
  PencilIcon,
  ScaleIcon,
  TrashIcon,
  TruckIcon
} from 'lucide-react'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { DirectionIcon, ItemCode, ItemTypeBadge, PreferredBadge } from '@/components/stock-bits'
import { qk } from '@/lib/query-keys'
import { formatDate, formatDateTime, formatQty, formatRelative, formatWeight, MOVE_REASON_LABELS, pluralise } from '@/lib/format'
import { useAppMutation, useItemDetail } from '@/hooks/use-data'
import { useUiStore } from '@/store/ui'
import { cn } from '@/lib/utils'

/**
 * Everything known about one item, gathered from what were five separate sheets: the
 * master row, its stock, its place in every bill of materials, its ledger history, and
 * which orders are holding it.
 */
export function ItemDetailSheet({
  itemId,
  onClose
}: {
  itemId: string | null
  onClose: () => void
}): React.JSX.Element {
  const { data: detail, isLoading } = useItemDetail(itemId)
  const { openItemForm, openMoveForm } = useUiStore()
  const [confirmDelete, setConfirmDelete] = useState(false)

  const archive = useAppMutation(
    ({ id, archived }: { id: string; archived: boolean }) => window.api.items.setArchived(id, archived),
    {
      invalidate: [qk.itemsRoot, qk.stats],
      successMessage: (_r, args) => (args.archived ? "物料已归档" : "物料已恢复")
    }
  )

  const remove = useAppMutation((id: string) => window.api.items.remove(id), {
    invalidate: [qk.itemsRoot, qk.stats, qk.locationSummaries],
    successMessage: "物料已删除",
    onSuccess: (result) => {
      if (result.ok) {
        setConfirmDelete(false)
        onClose()
      }
    }
  })

  const item = detail?.item

  return (
    <Sheet open={!!itemId} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
        {isLoading || !detail || !item ? (
          <div className="space-y-4 p-6">
            <Skeleton className="h-8 w-48" />
            <Skeleton className="h-24" />
            <Skeleton className="h-48" />
          </div>
        ) : (
          <>
            <SheetHeader className="space-y-1">
              <div className="flex items-center gap-2">
                <ItemCode code={item.code} className="text-sm" />
                <ItemTypeBadge type={item.type} />
                {item.archivedAt && (
                  <Badge variant="muted" className="h-5 px-1.5 text-[10px]">
                    已归档
                  </Badge>
                )}
              </div>
              <SheetTitle className="text-left text-lg">{item.name}</SheetTitle>
            </SheetHeader>

            <div className="space-y-4 px-4 pb-6">
              {detail.photo && (
                <img
                  src={detail.photo}
                  alt={item.code}
                  className="max-h-56 w-full rounded-lg border object-contain bg-muted/20"
                />
              )}

              {/* --- the numbers, and the arithmetic behind them --- */}
              <div className="rounded-lg border p-3">
                <div className="grid grid-cols-3 gap-3 text-center">
                  <div>
                    <p className="text-[11px] text-muted-foreground">现存量</p>
                    <p className={cn('text-xl font-semibold tabular-nums', item.currentStock < 0 && 'text-destructive')}>
                      {formatQty(item.currentStock)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-muted-foreground">已预留</p>
                    <p className="text-xl font-semibold tabular-nums">{formatQty(item.committed)}</p>
                  </div>
                  <div>
                    <p className="text-[11px] text-muted-foreground">可用</p>
                    <p className={cn('text-xl font-semibold tabular-nums', item.freeStock < 0 && 'text-destructive')}>
                      {formatQty(item.freeStock)}
                    </p>
                  </div>
                </div>
                <p className="mt-2 text-center text-[11px] text-muted-foreground">
                  {formatQty(item.openingStock)} 期初 + {formatQty(item.totalInward)} 入 −{' '}
                  {formatQty(item.totalOutward)} 出 = {formatQty(item.currentStock)} {item.unit}
                </p>
                {item.reorderLevel > 0 && (
                  <p
                    className={cn(
                      'mt-1 text-center text-[11px]',
                      item.belowReorder ? 'font-medium text-amber-600' : 'text-muted-foreground'
                    )}
                  >
                    {item.belowReorder ? 'Below' : 'Above'} 补货点为 {formatQty(item.reorderLevel, item.unit)}
                  </p>
                )}
              </div>

              <CostInitialization key={item.id} itemId={item.id} quantity={item.currentStock} cost={detail.cost} />

              {/* 30-day balance: the ledger made visible. */}
              {detail.balanceHistory.length > 0 && (
                <div className="h-20">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={detail.balanceHistory} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
                      <YAxis hide domain={['dataMin - 1', 'dataMax + 1']} />
                      <ChartTooltip
                        contentStyle={{
                          background: 'var(--popover)',
                          border: '1px solid var(--border)',
                          borderRadius: 6,
                          fontSize: 11
                        }}
                        labelFormatter={(label) => String(label)}
                      />
                      <Area
                        type="stepAfter"
                        dataKey="balance"
                        name="Balance"
                        stroke="var(--color-blue-500)"
                        fill="var(--color-blue-500)"
                        fillOpacity={0.15}
                        strokeWidth={1.5}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                  <p className="text-center text-[10px] text-muted-foreground">近三十天库存余额</p>
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" className="gap-1.5" onClick={() => openMoveForm({ itemId: item.id, direction: 'in' })}>
                  <ArrowDownUpIcon className="size-3.5" />
                  记录库存变动
                </Button>
                <Button size="sm" variant="outline" className="gap-1.5" onClick={() => openItemForm(item.id)}>
                  <PencilIcon className="size-3.5" />
                  编辑
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="gap-1.5"
                  onClick={() => archive.mutate({ id: item.id, archived: !item.archivedAt })}
                >
                  <ArchiveIcon className="size-3.5" />
                  {item.archivedAt ? "恢复" : '归档'}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="gap-1.5 text-destructive hover:text-destructive"
                  onClick={() => setConfirmDelete(true)}
                >
                  <TrashIcon className="size-3.5" />
                  删除
                </Button>
              </div>

              <Separator />

              {/* --- the fields, each with what it is for --- */}
              <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                <Field label="单位" value={item.unit} />
                <Field
                  label="库位"
                  value={item.location}
                  icon={MapPinIcon}
                  hint={item.location ? undefined : "设置库位以分组拣料清单"}
                />
                <Field
                  label="首选供应商"
                  value={detail.suppliers.find((s) => s.isPreferred)?.supplierName}
                  icon={TruckIcon}
                  hint="未设供应商"
                />
                <Field
                  label="其他供应来源"
                  value={
                    detail.suppliers.length > 1
                      ? detail.suppliers.filter((s) => !s.isPreferred).map((s) => s.supplierName).join(', ')
                      : null
                  }
                  hint={detail.suppliers.length === 1 ? "仅一个供应来源" : '—'}
                />
                <Field label="净重" value={formatWeight(item.netWeight)} icon={ScaleIcon} />
                <Field label="毛重" value={formatWeight(item.grossWeight)} />
                <Field
                  label="每箱"
                  value={item.quantityPacked != null ? formatQty(item.quantityPacked, item.unit) : null}
                  icon={PackageIcon}
                  hint={item.quantityPacked == null ? "设置后可计算箱数" : undefined}
                />
                <Field label="包装箱" value={item.packingBoxLabel} icon={BoxIcon} />
                <Field label="货架" value={item.rack} hint="未设货架" />
                <Field label="最近变动" value={item.lastMovedAt ? formatRelative(item.lastMovedAt) : 'never'} />
                <Field label="用于" value={item.usedInBomCount > 0 ? pluralise(item.usedInBomCount, 'product') : null} />
              </div>

              {item.notes && (
                <div className="rounded-md bg-muted/40 p-2.5 text-sm">
                  <p className="mb-1 text-[11px] text-muted-foreground">备注</p>
                  <p className="whitespace-pre-wrap">{item.notes}</p>
                </div>
              )}

              <Tabs defaultValue="ledger">
                <TabsList className="w-full">
                  <TabsTrigger value="ledger" className="flex-1 text-xs">
                    流水（{detail.recentMoves.length})
                  </TabsTrigger>
                  <TabsTrigger value="suppliers" className="flex-1 text-xs">
                    供应商（{detail.suppliers.length}）
                  </TabsTrigger>
                  <TabsTrigger value="bom" className="flex-1 text-xs">
                    物料清单
                  </TabsTrigger>
                  <TabsTrigger value="orders" className="flex-1 text-xs">
                    已预留（{detail.commitments.length}）
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="ledger" className="mt-3 space-y-1.5">
                  {detail.recentMoves.length === 0 ? (
                    <p className="py-6 text-center text-sm text-muted-foreground">
                      暂无流水。期初库存为 {formatQty(item.openingStock, item.unit)}.
                    </p>
                  ) : (
                    detail.recentMoves.map((move) => (
                      <div
                        key={move.id}
                        className={cn(
                          'flex items-start gap-2 rounded-md border px-2.5 py-1.5 text-sm',
                          (move.voidedAt || move.reversedAt) && 'opacity-50'
                        )}
                      >
                        <DirectionIcon direction={move.direction} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline gap-2">
                            <span className={cn('font-medium tabular-nums', (move.voidedAt || move.reversedAt) && 'line-through')}>
                              {formatQty(move.qty, move.itemUnit)}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              {move.reversalOfId ? '冲销' : (MOVE_REASON_LABELS[move.reason] ?? move.reason)}
                            </span>
                            {move.orderNo && (
                              <Badge variant="muted" className="h-4 px-1 text-[10px]">
                                订单 {move.orderNo}
                              </Badge>
                            )}
                          </div>
                          <p className="text-[11px] text-muted-foreground">
                            {formatDate(move.movedAt)}
                            {move.referenceNo ? ` · 参考编号 ${move.referenceNo}` : ''}
                            {move.remarks ? ` · ${move.remarks}` : ''}
                          </p>
                          {move.voidedAt && (
                            <p className="text-[11px] text-destructive">作废原因： {move.voidedReason}</p>
                          )}
                          {move.reversedAt && !move.voidedAt && (
                            <p className="text-[11px] text-destructive">已冲销 · 原记录保留</p>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </TabsContent>

                <TabsContent value="suppliers" className="mt-3 space-y-1.5">
                  {detail.suppliers.length === 0 ? (
                    <p className="py-6 text-center text-sm text-muted-foreground">
                      未设置供应商，无法列入采购清单。请编辑物料并添加。
                    </p>
                  ) : (
                    detail.suppliers.map((link) => (
                      <div key={link.id} className="rounded-md border px-2.5 py-2 text-sm">
                        <div className="flex items-center gap-2">
                          <span className="min-w-0 flex-1 truncate font-medium">{link.supplierName}</span>
                          {link.isPreferred && <PreferredBadge />}
                        </div>
                        <div className="mt-0.5 flex flex-wrap gap-x-3 text-[11px] text-muted-foreground">
                          {link.supplierSku && <span>供应商编号 {link.supplierSku}</span>}
                          {link.unitPrice != null && <span>{link.unitPrice.toLocaleString()} 每 {item.unit}</span>}
                          {link.effectiveLeadTimeDays != null && (
                            <span>{pluralise(link.effectiveLeadTimeDays, 'day')} 交期</span>
                          )}
                          {link.supplierContact && <span>{link.supplierContact}</span>}
                          {link.supplierPhone && <span>{link.supplierPhone}</span>}
                        </div>
                      </div>
                    ))
                  )}
                </TabsContent>

                <TabsContent value="bom" className="mt-3 space-y-3">
                  {detail.componentsOf.length > 0 && (
                    <div>
                      <p className="mb-1.5 text-[11px] text-muted-foreground">组成组件</p>
                      <div className="space-y-1">
                        {detail.componentsOf.map((line) => (
                          <div key={line.id} className="flex items-center justify-between text-sm">
                            <span className="flex items-center gap-2">
                              <ItemCode code={line.rmCode} />
                              <span className="truncate text-muted-foreground">{line.rmName}</span>
                            </span>
                            <span className="tabular-nums">
                              {formatQty(line.qtyPerUnit, line.rmUnit)}
                              {line.scrapPercent > 0 && (
                                <span className="ml-1 text-[11px] text-muted-foreground">+{line.scrapPercent}% 损耗</span>
                              )}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {detail.usedIn.length > 0 && (
                    <div>
                      <p className="mb-1.5 text-[11px] text-muted-foreground">用于生产</p>
                      <div className="space-y-1">
                        {detail.usedIn.map((line) => (
                          <div key={line.id} className="flex items-center justify-between text-sm">
                            <span className="flex items-center gap-2">
                              <ItemCode code={line.fgCode} />
                              <span className="truncate text-muted-foreground">{line.fgName}</span>
                            </span>
                            <span className="tabular-nums">{formatQty(line.qtyPerUnit, line.rmUnit)} 每件</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {detail.componentsOf.length === 0 && detail.usedIn.length === 0 && (
                    <p className="py-6 text-center text-sm text-muted-foreground">
                      未用于任何物料清单。
                    </p>
                  )}
                </TabsContent>

                <TabsContent value="orders" className="mt-3 space-y-1.5">
                  {detail.commitments.length === 0 ? (
                    <p className="py-6 text-center text-sm text-muted-foreground">
                      此物料未被未完成订单预留。
                    </p>
                  ) : (
                    detail.commitments.map((commitment) => (
                      <div key={commitment.orderId} className="flex items-center justify-between rounded-md border px-2.5 py-1.5 text-sm">
                        <div>
                          <p className="font-medium">订单 {commitment.orderNo}</p>
                          <p className="text-[11px] text-muted-foreground">
                            {commitment.dueDate ? `交期 ${formatDate(commitment.dueDate)}` : "未设交期"}
                          </p>
                        </div>
                        <span className="tabular-nums">{formatQty(commitment.qty, item.unit)}</span>
                      </div>
                    ))
                  )}
                </TabsContent>
              </Tabs>

              <p className="text-center text-[10px] text-muted-foreground">
                已添加 {formatDateTime(item.createdAt)}
              </p>
            </div>

            <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>删除 {item.code}?</AlertDialogTitle>
                  <AlertDialogDescription>
                    删除不可撤销。有流水、物料清单或订单引用的物料无法删除，请使用归档保留历史。
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>取消</AlertDialogCancel>
                  <AlertDialogAction
                    className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                    onClick={(e) => {
                      e.preventDefault()
                      remove.mutate(item.id)
                    }}
                  >
                    删除
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}

function Field({
  label,
  value,
  icon: Icon,
  hint
}: {
  label: string
  value: string | number | null | undefined
  icon?: typeof MapPinIcon
  hint?: string
}): React.JSX.Element {
  return (
    <div>
      <p className="text-[11px] text-muted-foreground">{label}</p>
      {value != null && value !== '' && value !== '—' ? (
        <p className="flex items-center gap-1 truncate">
          {Icon && <Icon className="size-3 shrink-0 text-muted-foreground" />}
          {value}
        </p>
      ) : (
        <p className="text-muted-foreground/50">{hint ?? '—'}</p>
      )}
    </div>
  )
}
