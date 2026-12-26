import { useEffect, useRef, useState } from 'react'
import { InfoIcon, Loader2Icon, TrashIcon, UploadIcon } from 'lucide-react'
import type { ItemType } from '@shared/types'
import { ITEM_TYPES } from '@shared/types'
import type { ItemInput } from '@shared/api'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ItemSupplierEditor, type DraftLink } from '@/features/item-supplier-editor'
import { qk } from '@/lib/query-keys'
import { ACCEPTED_IMAGE_TYPES, formatBytes, preparePhoto } from '@/lib/photo'
import { useAppMutation, useItemDetail, useItemLocations, useItemRacks, usePackingBoxes, useItemUnits, useSettings } from '@/hooks/use-data'
import { useUiStore } from '@/store/ui'
import { cn } from '@/lib/utils'

type FormState = {
  code: string
  name: string
  specification: string
  unit: string
  type: ItemType
  openingStock: string
  reorderLevel: string
  netWeight: string
  grossWeight: string
  packingBoxId: string
  quantityPacked: string
  location: string
  rack: string
  notes: string
}

const EMPTY: FormState = {
  code: '',
  name: '',
  specification: '',
  unit: "个",
  type: 'RM',
  openingStock: '',
  reorderLevel: '',
  netWeight: '',
  grossWeight: '',
  packingBoxId: '',
  quantityPacked: '',
  location: '',
  rack: '',
  notes: ''
}

const num = (value: string): number | null => {
  const trimmed = value.trim()
  if (!trimmed) return null
  const parsed = Number(trimmed.replace(/,/g, ''))
  return Number.isFinite(parsed) ? parsed : null
}

/**
 * The Item_Master sheet as a form. Every column from the workbook is here, plus the
 * things it had no room for: several suppliers, a rack within the location, and a photo.
 *
 * Fields are grouped by the feature they drive rather than by spreadsheet column order.
 */
export function ItemFormDialog(): React.JSX.Element {
  const { itemFormOpen, itemFormId, itemFormDefaults, closeItemForm } = useUiStore()
  const { data: detail } = useItemDetail(itemFormOpen ? itemFormId : null)
  // 物料编辑弹窗未打开时不预取字典，避免首屏和切页时产生无意义 IPC。
  const { data: units } = useItemUnits(itemFormOpen)
  const { data: locations } = useItemLocations(itemFormOpen)
  const { data: racks } = useItemRacks(itemFormOpen)
  const { data: boxes } = usePackingBoxes(false, itemFormOpen)
  const { data: settings } = useSettings()

  const [form, setForm] = useState<FormState>(EMPTY)
  const [links, setLinks] = useState<DraftLink[]>([])
  const [photo, setPhoto] = useState<{ preview: string; bytes: number } | null>(null)
  const [photoPending, setPhotoPending] = useState(false)
  const [photoCleared, setPhotoCleared] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const editing = !!itemFormId

  useEffect(() => {
    if (!itemFormOpen) return
    setPhotoPending(false)
    setPhotoCleared(false)

    if (editing && detail) {
      const item = detail.item
      setForm({
        code: item.code,
        name: item.name,
        specification: item.specification ?? '',
        unit: item.unit,
        type: item.type,
        openingStock: String(item.openingStock),
        reorderLevel: item.reorderLevel ? String(item.reorderLevel) : '',
        netWeight: item.netWeight != null ? String(item.netWeight) : '',
        grossWeight: item.grossWeight != null ? String(item.grossWeight) : '',
        packingBoxId: item.packingBoxId ?? '',
        quantityPacked: item.quantityPacked != null ? String(item.quantityPacked) : '',
        location: item.location ?? '',
        rack: item.rack ?? '',
        notes: item.notes ?? ''
      })
      setLinks(
        detail.suppliers.map((l) => ({
          supplierId: l.supplierId,
          supplierName: l.supplierName,
          isPreferred: l.isPreferred,
          supplierSku: l.supplierSku,
          unitPrice: l.unitPrice,
          leadTimeDays: l.leadTimeDays
        }))
      )
      setPhoto(detail.photo ? { preview: detail.photo, bytes: detail.photoMeta?.bytes ?? 0 } : null)
    } else if (!editing) {
      setForm({
        ...EMPTY,
        unit: settings?.defaultUnit ?? "个",
        code: itemFormDefaults?.code ?? '',
        type: itemFormDefaults?.type ?? 'RM'
      })
      setLinks([])
      setPhoto(null)
    }
  }, [itemFormOpen, editing, detail, itemFormDefaults, settings?.defaultUnit])

  const set = <K extends keyof FormState>(key: K, value: FormState[K]): void =>
    setForm((prev) => ({ ...prev, [key]: value }))

  const payload = (): ItemInput => ({
    code: form.code.trim(),
    name: form.name.trim() || form.code.trim(),
    specification: form.specification.trim() || null,
    unit: form.unit.trim() || "个",
    type: form.type,
    openingStock: num(form.openingStock) ?? 0,
    reorderLevel: num(form.reorderLevel) ?? 0,
    netWeight: num(form.netWeight),
    grossWeight: num(form.grossWeight),
    packingBoxId: form.packingBoxId || null,
    quantityPacked: num(form.quantityPacked),
    location: form.location.trim() || null,
    rack: form.rack.trim() || null,
    notes: form.notes.trim() || null,
    // Only suppliers that already exist go through here; brand-new ones are created
    // first in `persistSuppliers` below and then linked.
    suppliers: links
      .filter((l) => !l.supplierId.startsWith('new:'))
      .map((l) => ({
        supplierId: l.supplierId,
        isPreferred: l.isPreferred,
        supplierSku: l.supplierSku,
        unitPrice: l.unitPrice,
        leadTimeDays: l.leadTimeDays
      }))
  })

  /**
   * Creates any supplier typed inline, then links it. Runs after the item exists,
   * because a link needs both ends.
   */
  const persistSuppliers = async (itemId: string): Promise<void> => {
    const pending = links.filter((l) => l.supplierId.startsWith('new:'))
    for (const link of pending) {
      const extra = link as DraftLink & { pendingContact?: string | null; pendingPhone?: string | null }
      await window.api.items.createAndAttachSupplier(
        itemId,
        {
          name: link.supplierName,
          contact: extra.pendingContact ?? null,
          phone: extra.pendingPhone ?? null,
          leadTimeDays: link.leadTimeDays
        },
        { supplierSku: link.supplierSku, unitPrice: link.unitPrice, leadTimeDays: link.leadTimeDays }
      )
    }
    // Whichever row was marked preferred wins, even if it was one of the new ones.
    const preferred = links.find((l) => l.isPreferred)
    if (preferred?.supplierId.startsWith('new:')) {
      const saved = await window.api.items.suppliers(itemId)
      const match = saved.find((s) => s.supplierName === preferred.supplierName)
      if (match) await window.api.items.setPreferredSupplier(itemId, match.supplierId)
    }
  }

  const persistPhoto = async (itemId: string): Promise<void> => {
    if (photoCleared) {
      await window.api.items.removePhoto(itemId)
      return
    }
    if (!pendingPhoto.current) return
    await window.api.items.setPhoto({ itemId, ...pendingPhoto.current })
    pendingPhoto.current = null
  }

  const pendingPhoto = useRef<{
    mime: string
    thumbBase64: string
    fullBase64: string
    width: number
    height: number
  } | null>(null)

  const invalidate = [qk.itemsRoot, qk.stats, qk.itemLocations, qk.itemRacks, qk.itemUnits, qk.suppliersRoot, qk.purchasing]

  const create = useAppMutation(
    async (input: ItemInput) => {
      const result = await window.api.items.create(input)
      if (!result.duplicate) {
        await persistSuppliers(result.item.id)
        await persistPhoto(result.item.id)
      }
      return result
    },
    {
      invalidate,
      successMessage: (result) =>
        result.duplicate ? `${result.item.code} 已存在` : `${result.item.code} 已添加`,
      onSuccess: () => closeItemForm()
    }
  )

  const update = useAppMutation(
    async ({ id, input }: { id: string; input: Partial<ItemInput> }) => {
      const result = await window.api.items.update(id, input)
      await persistSuppliers(id)
      await persistPhoto(id)
      return result
    },
    {
      invalidate: [...invalidate, qk.bomRoot, qk.locationSummaries, qk.editablesBoxes],
      successMessage: "物料已保存",
      onSuccess: () => closeItemForm()
    }
  )

  const pickPhoto = async (file: File | undefined): Promise<void> => {
    if (!file) return
    setPhotoPending(true)
    try {
      const prepared = await preparePhoto(file)
      pendingPhoto.current = {
        mime: prepared.mime,
        thumbBase64: prepared.thumbBase64,
        fullBase64: prepared.fullBase64,
        width: prepared.width,
        height: prepared.height
      }
      setPhoto({ preview: prepared.previewUrl, bytes: prepared.fullBytes })
      setPhotoCleared(false)
    } catch (err) {
      toast.error("无法使用此图片", {
        description: err instanceof Error ? err.message : String(err)
      })
    } finally {
      setPhotoPending(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const submit = (): void => {
    if (!form.code.trim()) return
    if (editing && itemFormId) update.mutate({ id: itemFormId, input: payload() })
    else create.mutate(payload())
  }

  const gross = num(form.grossWeight)
  const net = num(form.netWeight)
  const grossBelowNet = gross != null && net != null && gross < net
  const busy = create.isPending || update.isPending || photoPending
  const typeMeta = ITEM_TYPES.find((t) => t.value === form.type)
  const openingLocked = editing && (detail?.recentMoves.length ?? 0) > 0

  return (
    <Dialog open={itemFormOpen} onOpenChange={(open) => !open && closeItemForm()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{editing ? `编辑 ${form.code}` : "新建物料"}</DialogTitle>
          <DialogDescription>
            {editing
              ? "期初库存为初始余额，后续库存变动在此基础上累计。"
              : "仅编码必填，其他信息可稍后填写。"}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          {/* ---------------- identity, photo and type ---------------- */}
          <div className="flex gap-4">
            <div className="shrink-0 space-y-1.5">
              <Label>照片</Label>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className={cn(
                  'group relative flex size-24 items-center justify-center overflow-hidden rounded-md border transition-colors',
                  photo ? 'border-border' : 'border-dashed hover:border-foreground/30'
                )}
              >
                {photoPending ? (
                  <Loader2Icon className="size-5 animate-spin text-muted-foreground" />
                ) : photo ? (
                  <>
                    <img src={photo.preview} alt={form.code} className="size-full object-cover" />
                    <span className="absolute inset-0 hidden items-center justify-center bg-background/70 text-xs group-hover:flex">
                      替换
                    </span>
                  </>
                ) : (
                  <span className="flex flex-col items-center gap-1 text-muted-foreground">
                    <UploadIcon className="size-4" />
                    <span className="text-[10px]">添加照片</span>
                  </span>
                )}
              </button>
              <input
                ref={fileRef}
                type="file"
                accept={ACCEPTED_IMAGE_TYPES}
                className="hidden"
                onChange={(e) => void pickPhoto(e.target.files?.[0])}
              />
              {photo && (
                <button
                  type="button"
                  className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-destructive"
                  onClick={() => {
                    setPhoto(null)
                    pendingPhoto.current = null
                    setPhotoCleared(true)
                  }}
                >
                  <TrashIcon className="size-2.5" />
                  移除
                </button>
              )}
              {photo && photo.bytes > 0 && (
                <p className="text-[10px] text-muted-foreground">{formatBytes(photo.bytes)}</p>
              )}
            </div>

            <div className="min-w-0 flex-1 space-y-3">
              <div className="grid gap-3 sm:grid-cols-[1fr_1.6fr]">
                <div className="space-y-1.5">
                  <Label htmlFor="code">物料编码</Label>
                  <Input
                    id="code"
                    value={form.code}
                    onChange={(e) => set('code', e.target.value)}
                    placeholder="RM-01"
                    className="font-mono"
                    autoFocus={!editing}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="name">物料名称</Label>
                  <Input
                    id="name"
                    value={form.name}
                    onChange={(e) => set('name', e.target.value)}
                    placeholder="默认使用编码"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="specification">规格型号</Label>
                <Input id="specification" value={form.specification} onChange={e => set('specification', e.target.value)} />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>类型</Label>
                  <Select value={form.type} onValueChange={(value) => set('type', value as ItemType)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ITEM_TYPES.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          <span className="font-mono text-[10px] text-muted-foreground">{option.short}</span>
                          <span className="ml-2">{option.label}</span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {typeMeta && <p className="text-[11px] text-muted-foreground">{typeMeta.hint}</p>}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="unit">单位</Label>
                  <Input
                    id="unit"
                    value={form.unit}
                    onChange={(e) => set('unit', e.target.value)}
                    list="unit-options"
                    placeholder="个"
                  />
                  <datalist id="unit-options">
                    {(units ?? []).map((unit) => (
                      <option key={unit} value={unit} />
                    ))}
                  </datalist>
                </div>
              </div>
            </div>
          </div>

          <Separator />

          {/* ---------------------------- stock ---------------------------- */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="opening">期初库存</Label>
              <Input
                id="opening"
                value={form.openingStock}
                onChange={(e) => set('openingStock', e.target.value)}
                placeholder="0"
                inputMode="decimal"
                disabled={openingLocked}
              />
              {openingLocked && (
                <p className="text-[11px] text-muted-foreground">
                  此物料已有流水，库存请通过调整记录修正。
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="reorder" className="flex items-center gap-1">
                补货点
                <Tooltip>
                  <TooltipTrigger asChild>
                    <InfoIcon className="size-3 text-muted-foreground" />
                  </TooltipTrigger>
                  <TooltipContent className="max-w-xs">
                    可用库存降至此值时提醒。留空或填零表示不提醒。
                  </TooltipContent>
                </Tooltip>
              </Label>
              <Input
                id="reorder"
                value={form.reorderLevel}
                onChange={(e) => set('reorderLevel', e.target.value)}
                placeholder="不提醒"
                inputMode="decimal"
              />
            </div>
          </div>

          <Separator />

          {/* --------------------- packing and weight --------------------- */}
          <div className="space-y-3">
            <p className="text-xs font-medium text-muted-foreground">包装与重量</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>包装箱</Label>
                <Select
                  value={form.packingBoxId || 'none'}
                  onValueChange={(value) => set('packingBoxId', value === 'none' ? '' : value)}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="未选择包装箱" />
                  </SelectTrigger>
                  <SelectContent className="max-h-64">
                    <SelectItem value="none">未选择包装箱</SelectItem>
                    {(boxes ?? []).map((box) => (
                      <SelectItem key={box.id} value={box.id}>
                        {box.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-[11px] text-muted-foreground">
                  规格可在基础资料中维护 <span className="font-medium">基础资料</span>.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="qtyPacked">每箱数量</Label>
                <Input
                  id="qtyPacked"
                  value={form.quantityPacked}
                  onChange={(e) => set('quantityPacked', e.target.value)}
                  placeholder="e.g. 24"
                  inputMode="decimal"
                />
                <p className="text-[11px] text-muted-foreground">用于计算订单箱数。</p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="net">单件净重（千克）</Label>
                <Input
                  id="net"
                  value={form.netWeight}
                  onChange={(e) => set('netWeight', e.target.value)}
                  placeholder="0"
                  inputMode="decimal"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="gross">单件毛重（千克）</Label>
                <Input
                  id="gross"
                  value={form.grossWeight}
                  onChange={(e) => set('grossWeight', e.target.value)}
                  placeholder="0"
                  inputMode="decimal"
                  aria-invalid={grossBelowNet}
                />
                {grossBelowNet && (
                  <p className="text-[11px] text-destructive">
                    毛重不能小于净重。
                  </p>
                )}
              </div>
            </div>
          </div>

          <Separator />

          {/* ----------------------- where it lives ----------------------- */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="location">库位</Label>
              <Input
                id="location"
                value={form.location}
                onChange={(e) => set('location', e.target.value)}
                list="location-options"
                placeholder="库区 A"
              />
              <datalist id="location-options">
                {(locations ?? []).map((location) => (
                  <option key={location} value={location} />
                ))}
              </datalist>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rack">货架</Label>
              <Input
                id="rack"
                value={form.rack}
                onChange={(e) => set('rack', e.target.value)}
                list="rack-options"
                placeholder="R-12"
              />
              <datalist id="rack-options">
                {(racks ?? []).map((rack) => (
                  <option key={rack} value={rack} />
                ))}
              </datalist>
              <p className="text-[11px] text-muted-foreground">
                拣料顺序先按库位，再按货架。
              </p>
            </div>
          </div>

          <Separator />

          {/* ------------------------- suppliers ------------------------- */}
          <ItemSupplierEditor links={links} onChange={setLinks} />

          <Separator />

          <div className="space-y-1.5">
            <Label htmlFor="notes">备注</Label>
            <Textarea
              id="notes"
              value={form.notes}
              onChange={(e) => set('notes', e.target.value)}
              rows={2}
              placeholder="记录此物料的相关信息"
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={closeItemForm} disabled={busy}>
            取消
          </Button>
          <Button onClick={submit} disabled={!form.code.trim() || busy}>
            {busy && <Loader2Icon className="mr-1.5 size-3.5 animate-spin" />}
            {editing ? "保存更改" : "添加物料"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
