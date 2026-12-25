import { useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { ItemCostSummary } from '@shared/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { qk } from '@/lib/query-keys'

export function CostInitialization({ itemId, quantity, cost }: {
  itemId: string
  quantity: number
  cost: ItemCostSummary | null
}): React.JSX.Element | null {
  const client = useQueryClient()
  const [value, setValue] = useState('')
  const [basis, setBasis] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  if (!cost) return null

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await window.api.costs.initialize({ itemId, quantity: quantity.toFixed(4), value, basis })
      setValue('')
      setBasis('')
      await client.invalidateQueries({ queryKey: qk.itemsRoot })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  if (cost.status === 'ready') {
    const minor = BigInt(cost.valueMinor ?? 0)
    const unit = cost.averageCostMicros == null ? null : BigInt(cost.averageCostMicros)
    return <p className="text-sm">库存金额 ¥{(minor / 100n).toString()}.{(minor % 100n).toString().padStart(2, '0')}
      {' · '}平均成本 {unit == null ? '—' : `¥${unit / 1000000n}.${(unit % 1000000n).toString().padStart(6, '0')}`}</p>
  }
  if (cost.status !== 'pending') return <p className="text-sm text-destructive">库存数量异常，请先核对历史数据。</p>
  return (
    <form onSubmit={submit} className="space-y-2 rounded-lg border p-3">
      <p className="text-sm font-medium">成本待初始化</p>
      <p className="text-xs text-muted-foreground">按已核实的当前库存 {quantity} 录入总金额，初始化不会改变数量。</p>
      <Input value={value} onChange={e => setValue(e.target.value)} placeholder="已核实库存总金额（元）" required />
      <Input value={basis} onChange={e => setBasis(e.target.value)} placeholder="成本依据或凭证编号" required maxLength={1000} />
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Button type="submit" disabled={busy}>确认初始化</Button>
    </form>
  )
}
