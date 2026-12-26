import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { AlertTriangleIcon, CheckCircle2Icon, FileSpreadsheetIcon, UploadIcon } from 'lucide-react'
import type { ItemImportPreview, ItemImportPreviewRow, ItemImportResult, ItemImportMode } from '@shared/item-import'
import { ITEM_IMPORT_MODE_LABELS } from '@shared/item-import'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatDateTime } from '@/lib/format'

type Filter = 'all' | 'error' | 'create' | 'update' | 'unchanged'
const ACTION_LABELS: Record<ItemImportPreviewRow['action'], string> = {
  create: '新增', update: '更新', unchanged: '无变化', skipped: '新增模式跳过', error: '错误'
}
const ACTION_BADGES: Record<ItemImportPreviewRow['action'], 'success' | 'default' | 'muted' | 'destructive'> = {
  create: 'success', update: 'default', unchanged: 'muted', skipped: 'muted', error: 'destructive'
}

function messageOf(error: unknown): string { return error instanceof Error ? error.message : String(error) }

function CountBox({ label, value, tone }: { label: string; value: number; tone?: string }): React.JSX.Element {
  return <div className="rounded-md border px-3 py-2"><p className="text-xs text-muted-foreground">{label}</p><p className={`mt-0.5 text-xl font-semibold tabular-nums ${tone ?? ''}`}>{value.toLocaleString('zh-CN')}</p></div>
}

/** 物料档案 Excel 导入的全流程：选择文件 → 预览/校验 → 确认事务写入 → 结果。 */
export function ItemImportDialog({ open, onClose }: { open: boolean; onClose: () => void }): React.JSX.Element {
  const [preview, setPreview] = useState<ItemImportPreview | null>(null)
  const [result, setResult] = useState<ItemImportResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState<Filter>('all')

  useEffect(() => {
    if (!open) return
    setPreview(null); setResult(null); setError(''); setBusy(false); setFilter('all')
  }, [open])

  async function choose(): Promise<void> {
    setBusy(true); setError('')
    try {
      const next = await window.api.items.importChoose('upsert')
      if (next) { setPreview(next); setResult(null); setFilter('all') }
    } catch (err) { setError(messageOf(err)) } finally { setBusy(false) }
  }

  async function changeMode(mode: ItemImportMode): Promise<void> {
    if (!preview || preview.mode === mode || busy) return
    setBusy(true); setError('')
    try { setPreview(await window.api.items.importSetMode(preview.token, mode)) }
    catch (err) { setError(messageOf(err)) } finally { setBusy(false) }
  }

  async function execute(): Promise<void> {
    if (!preview || preview.counts.errorCount > 0 || busy) return
    setBusy(true); setError('')
    try {
      const done = await window.api.items.importExecute(preview.token)
      setResult(done); setPreview(null)
      toast.success(`导入完成：新增 ${done.counts.newCount}，更新 ${done.counts.updateCount}`)
    } catch (err) { setError(messageOf(err)) } finally { setBusy(false) }
  }

  async function exportErrors(): Promise<void> {
    if (!preview) return
    setBusy(true); setError('')
    try {
      const saved = await window.api.items.importExportErrors(preview.token)
      if (saved.path) toast.success('错误清单已导出为 CSV', { description: saved.path })
    } catch (err) { setError(messageOf(err)) } finally { setBusy(false) }
  }

  const counts = preview?.counts
  const rows = preview?.rows ?? []
  const filtered = rows.filter((row) => filter === 'all' ? true : filter === 'error' ? row.action === 'error' : filter === 'create' ? row.action === 'create' : filter === 'update' ? row.action === 'update' : row.action === 'unchanged' || row.action === 'skipped')
  const shown = filtered.slice(0, filter === 'error' ? 1000 : 200)
  const canExecute = !!preview && counts!.errorCount === 0 && counts!.newCount + counts!.updateCount > 0 && !busy

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onClose() }}>
      <DialogContent className="max-h-[91vh] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><FileSpreadsheetIcon className="size-5" />导入物料档案 Excel</DialogTitle>
          <DialogDescription>只匹配和修改物料基础资料，不修改库存数量、库存金额、平均成本、期初或任何历史流水。所有新增与更新先预览，确认后在同一事务写入并自动备份。</DialogDescription>
        </DialogHeader>

        {error && <div className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"><AlertTriangleIcon className="mr-1 inline size-3.5" />{error}</div>}

        {result ? (
          <div className="space-y-4">
            <div className="flex items-center gap-2 rounded-md border border-success/30 bg-success/10 px-3 py-2 text-sm text-success"><CheckCircle2Icon className="size-4" />导入完成，已写入数据库并生成导入批次。</div>
            <div className="grid gap-2 sm:grid-cols-2">
              <p><span className="text-muted-foreground">文件：</span>{result.fileName}</p>
              <p><span className="text-muted-foreground">时间：</span>{formatDateTime(result.importedAt)}</p>
              <p><span className="text-muted-foreground">模式：</span>{ITEM_IMPORT_MODE_LABELS[result.mode]}</p>
              <p><span className="text-muted-foreground">批次：</span><span className="break-all font-mono text-xs">{result.batchId}</span></p>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              <CountBox label="文件总行数" value={result.counts.totalRows} /><CountBox label="新增" value={result.counts.newCount} tone="text-success" /><CountBox label="更新" value={result.counts.updateCount} /><CountBox label="无变化" value={result.counts.unchangedCount} /><CountBox label="错误" value={result.counts.errorCount} />
            </div>
            <p className="break-all text-xs text-muted-foreground">导入前自动备份：{result.backupPath}</p>
            <div className="flex justify-end"><Button onClick={onClose}>完成</Button></div>
          </div>
        ) : !preview ? (
          <div className="space-y-4">
            <div className="rounded-md border bg-muted/30 p-4 text-sm leading-6">
              <p>1. 先在物料档案页点击「导出 Excel 模板」，得到 <strong>物料档案</strong> 和 <strong>使用说明</strong> 两个工作表。</p>
              <p>2. 在 Excel 中修改「物料档案」表：第 1 行表头保持不变，编码是唯一匹配键；空白单元格不会覆盖原值。</p>
              <p>3. 可在「库位」「货架」列填写存放位置（空白保留原值）。如需清空已有物料的规格型号、原始商品类别、备注、补货预警数量、库位或货架，请在「清空字段」列明确写字段名（多个用 | 分隔）；该列为空白不清空。</p>
              <p>4. 选回本窗口的文件后，先看预览统计与错误行。有错误则不可导入；确认后先自动备份，再在一个事务内写入。</p>
            </div>
            <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose} disabled={busy}>取消</Button><Button onClick={() => void choose()} disabled={busy}><UploadIcon className="size-4" />{busy ? '读取中…' : '选择 Excel 文件（.xlsx）'}</Button></div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/20 px-3 py-2 text-sm">
              <div><FileSpreadsheetIcon className="mr-1.5 inline size-4 text-muted-foreground" /><span className="font-medium">{preview.fileName}</span><span className="ml-2 text-xs text-muted-foreground">SHA-256 {preview.fileSha256.slice(0, 12)}…</span></div>
              <Button variant="outline" size="sm" onClick={() => void choose()} disabled={busy}>重新选择文件</Button>
            </div>
            <div aria-label="导入模式" className="grid gap-2 sm:grid-cols-2">
              {(['create_only', 'upsert'] as const).map((mode) => (
                <button key={mode} type="button" disabled={busy} onClick={() => void changeMode(mode)} className={`rounded-md border p-3 text-left transition-colors ${preview.mode === mode ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'hover:bg-muted/40'}`}>
                  <p className="text-sm font-medium">{ITEM_IMPORT_MODE_LABELS[mode]}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{mode === 'create_only' ? '只创建不存在的物料编码；已有物料完全保持原样，不修改任何字段。' : '创建不存在的物料，同时更新已有物料的基础资料（仅更新有差异的字段）。'}</p>
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              <CountBox label="文件总行数" value={counts!.totalRows} />
              <CountBox label="新增物料" value={counts!.newCount} tone="text-success" />
              <CountBox label="更新物料" value={counts!.updateCount} />
              <CountBox label="无变化物料" value={counts!.unchangedCount} />
              <CountBox label="错误行" value={counts!.errorCount} tone={counts!.errorCount ? 'text-destructive' : ''} />
            </div>
            {counts!.skippedExistingCount > 0 && <p className="text-xs text-muted-foreground">仅新增模式下跳过已存在的物料 {counts!.skippedExistingCount} 项，它们计入「无变化物料」，不写入任何字段。</p>}
            {counts!.errorCount > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                <span><AlertTriangleIcon className="mr-1 inline size-3.5" />存在 {counts!.errorCount} 行错误，默认不允许执行整批导入。请先导出错误清单，在 Excel 中修正后重新选择文件。</span>
                <Button variant="outline" size="sm" onClick={() => void exportErrors()} disabled={busy}>导出错误清单 CSV</Button>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">所有行已通过校验。确认后系统自动备份当前数据库，然后在同一事务中写入新增和更新；任一写入失败会整体回滚。空白字段不覆盖已有值。</p>
            )}

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {([['all', `全部 ${rows.length}`], ['error', `错误 ${counts!.errorCount}`], ['create', `新增 ${counts!.newCount}`], ['update', `更新 ${counts!.updateCount}`], ['unchanged', `无变化 ${counts!.unchangedCount}`]] as const).map(([key, label]) => (
                <button key={key} type="button" onClick={() => setFilter(key)} className={`rounded-md border px-2 py-1 ${filter === key ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'}`}>{label}</button>
              ))}
            </div>
            <div className="max-h-72 overflow-auto rounded-md border">
              <Table>
                <TableHeader><TableRow><TableHead className="w-16 text-right">行号</TableHead><TableHead className="w-36">物料编码</TableHead><TableHead>物料名称</TableHead><TableHead className="w-24">结果</TableHead><TableHead className="min-w-72">说明</TableHead></TableRow></TableHeader>
                <TableBody>
                  {shown.map((row) => <TableRow key={row.rowNumber}><TableCell className="text-right text-muted-foreground">{row.rowNumber}</TableCell><TableCell className="font-mono text-xs">{row.code}</TableCell><TableCell className="max-w-56 truncate">{row.name || '—'}</TableCell><TableCell><Badge variant={ACTION_BADGES[row.action]}>{ACTION_LABELS[row.action]}</Badge></TableCell><TableCell className={row.action === 'error' ? 'text-destructive' : 'text-xs text-muted-foreground'}>{row.message}</TableCell></TableRow>)}
                  {!shown.length && <TableRow><TableCell colSpan={5} className="py-8 text-center text-sm text-muted-foreground">该分类没有行。</TableCell></TableRow>}
                </TableBody>
              </Table>
            </div>
            {filtered.length > shown.length && <p className="text-xs text-muted-foreground">当前筛选共 {filtered.length} 行，仅显示前 {shown.length} 行；错误清单 CSV 包含全部错误行。</p>}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
              <p className="text-xs text-muted-foreground">当前预览：{ITEM_IMPORT_MODE_LABELS[preview.mode]}。修改模式会重新核对预览。</p>
              <div className="flex gap-2"><Button variant="ghost" onClick={onClose} disabled={busy}>取消</Button><Button onClick={() => void execute()} disabled={!canExecute}>{busy ? '处理中…' : counts!.errorCount > 0 ? '存在错误，不能执行' : counts!.newCount + counts!.updateCount === 0 ? '没有需要写入的变化' : `确认导入（新增 ${counts!.newCount} / 更新 ${counts!.updateCount}）`}</Button></div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
