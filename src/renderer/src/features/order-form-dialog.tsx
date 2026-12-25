import { useEffect, useState } from 'react'
import { AlertTriangleIcon, PackageIcon } from 'lucide-react'
import { ORDERABLE_TYPES } from '@shared/types'
import type { OrderInput } from '@shared/api'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { qk } from '@/lib/query-keys'
import { formatQty, toDateInput, fromDateInput } from '@/lib/format'
import { useAppMutation, useExplosion, useItems, useOrder } from '@/hooks/use-data'
import { useUiStore } from '@/store/ui'

/**
 * The Order_Received sheet as a form, with two things the sheet could not do: the date
 * is a real date (the source workbook had an order typed as 2026 instead of 2025, which
 * a text column happily accepted), and the bill of materials is previewed live so a
 * finished good with no components is obvious before the order is saved.
 */
export function OrderFormDialog(): React.JSX.Element {
  const { orderFormOpen, orderFormId, closeOrderForm } = useUiStore()
  const { data: existing } = useOrder(orderFormOpen ? orderFormId : null)
  // Things you can sell or produce: finished goods, sub-assemblies, and items bought
  // in finished and resold.
  const { data: itemsResult } = useItems({ scope: 'active', types: ORDERABLE_TYPES, sort: 'code', limit: 1000 })

  const [orderNo, setOrderNo] = useState('')
  const [orderDate, setOrderDate] = useState(toDateInput(Date.now()))
  const [fgItemId, setFgItemId] = useState('')
  const [qtyOrdered, setQtyOrdered] = useState('')
  const [customer, setCustomer] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [notes, setNotes] = useState('')

  const editing = !!orderFormId

  useEffect(() => {
    if (!orderFormOpen) return
    if (editing && existing) {
      setOrderNo(existing.orderNo)
      setOrderDate(toDateInput(existing.orderDate))
      setFgItemId(existing.fgItemId)
      setQtyOrdered(String(existing.qtyOrdered))
      setCustomer(existing.customer ?? '')
      setDueDate(toDateInput(existing.dueDate))
      setNotes(existing.notes ?? '')
    } else if (!editing) {
      setOrderNo('')
      setOrderDate(toDateInput(Date.now()))
      setFgItemId('')
      setQtyOrdered('')
      setCustomer('')
      setDueDate('')
      setNotes('')
    }
  }, [orderFormOpen, editing, existing])

  const quantity = Number(qtyOrdered.replace(/,/g, ''))
  const validQty = Number.isFinite(quantity) && quantity > 0
  const fgItems = itemsResult?.items ?? []
  const fg = fgItems.find((i) => i.id === fgItemId)

  // Previewing the explosion here turns "no bill of materials" into something the user
  // sees while creating the order, rather than an error when they later try to plan it.
  const { data: explosion } = useExplosion(orderFormOpen ? fgItemId || null : null, validQty ? quantity : 0)

  const payload = (): OrderInput => ({
    orderNo: orderNo.trim(),
    orderDate: fromDateInput(orderDate) ?? Date.now(),
    fgItemId,
    qtyOrdered: quantity,
    customer: customer.trim() || null,
    dueDate: fromDateInput(dueDate),
    notes: notes.trim() || null
  })

  const create = useAppMutation((input: OrderInput) => window.api.orders.create(input), {
    invalidate: [qk.ordersRoot, qk.stats],
    successMessage: (result) =>
      result.duplicate ? `订单 ${result.order.orderNo} 已存在` : `订单 ${result.order.orderNo} 已创建`,
    onSuccess: () => closeOrderForm()
  })

  const update = useAppMutation(
    ({ id, input }: { id: string; input: Partial<OrderInput> }) => window.api.orders.update(id, input),
    {
      invalidate: [qk.ordersRoot, qk.plansRoot, qk.itemsRoot, qk.stats, qk.purchasing],
      successMessage: "订单已保存",
      onSuccess: () => closeOrderForm()
    }
  )

  const submit = (): void => {
    if (!orderNo.trim() || !fgItemId || !validQty) return
    if (editing && orderFormId) update.mutate({ id: orderFormId, input: payload() })
    else create.mutate(payload())
  }

  // Changing either of these invalidates the saved plan, so say so up front.
  const materialChange =
    editing && existing && (quantity !== existing.qtyOrdered || fgItemId !== existing.fgItemId)
  const busy = create.isPending || update.isPending
  const boxes = fg?.quantityPacked && validQty ? Math.ceil(quantity / fg.quantityPacked) : null

  return (
    <Dialog open={orderFormOpen} onOpenChange={(open) => !open && closeOrderForm()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{editing ? `编辑订单 ${orderNo}` : "新建订单"}</DialogTitle>
          <DialogDescription>创建成品订单并计划所需物料。</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="orderNo">订单编号</Label>
              <Input
                id="orderNo"
                value={orderNo}
                onChange={(e) => setOrderNo(e.target.value)}
                placeholder="55"
                className="font-mono"
                autoFocus={!editing}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="orderDate">订单日期</Label>
              <Input id="orderDate" type="date" value={orderDate} onChange={(e) => setOrderDate(e.target.value)} />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>成品</Label>
            <Select value={fgItemId} onValueChange={setFgItemId}>
              <SelectTrigger>
                <SelectValue placeholder="选择成品" />
              </SelectTrigger>
              <SelectContent className="max-h-72">
                {fgItems.map((option) => (
                  <SelectItem key={option.id} value={option.id}>
                    <span className="font-mono text-xs">{option.code}</span>
                    <span className="ml-2 text-muted-foreground">{option.name}</span>
                    <span className="ml-1.5 font-mono text-[10px] text-muted-foreground/70">{option.type}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {fgItems.length === 0 && (
              <p className="text-[11px] text-muted-foreground">
                暂无可销售物料，请添加成品、在制品或外购物品。
              </p>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="qty">数量{fg ? ` (${fg.unit})` : ''}</Label>
              <Input
                id="qty"
                value={qtyOrdered}
                onChange={(e) => setQtyOrdered(e.target.value)}
                placeholder="0"
                inputMode="decimal"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="due">交期</Label>
              <Input id="due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="customer">客户</Label>
            <Input id="customer" value={customer} onChange={(e) => setCustomer(e.target.value)} placeholder="选填" />
          </div>

          {/* Live consequence of the order: what it needs, and how it ships. */}
          {fg && validQty && (
            <div className="space-y-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
              {explosion?.cycle ? (
                <p className="flex items-start gap-1.5 text-destructive">
                  <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
                  <span>此物料清单存在循环： {explosion.cycle.join(' → ')}</span>
                </p>
              ) : explosion && explosion.lines.length === 0 ? (
                <p className="flex items-start gap-1.5 text-amber-600">
                  <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
                  <span>
                    {fg.code} 尚无物料清单，暂不能计划，可先保存订单。
                  </span>
                </p>
              ) : (
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">预计需要</span>
                  <span>{explosion?.lines.length ?? 0} 个组件</span>
                </div>
              )}
              {boxes != null && (
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-muted-foreground">
                    <PackageIcon className="size-3.5" />
                    包装数量
                  </span>
                  <span>
                    {boxes} 箱{boxes === 1 ? '' : 'es'}
                    {fg.quantityPacked ? ` 每箱 ${formatQty(fg.quantityPacked)} /箱` : ''}
                  </span>
                </div>
              )}
            </div>
          )}

          {materialChange && (
            <p className="rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs text-amber-600">
              更改产品或数量会清除计划并释放预留库存，请重新计划。
            </p>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="orderNotes">备注</Label>
            <Textarea id="orderNotes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={closeOrderForm} disabled={busy}>
            取消
          </Button>
          <Button onClick={submit} disabled={!orderNo.trim() || !fgItemId || !validQty || busy}>
            {editing ? "保存更改" : "创建订单"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
