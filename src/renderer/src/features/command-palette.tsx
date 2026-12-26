import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowDownUpIcon, BoxesIcon, PlusIcon, ShoppingCartIcon } from 'lucide-react'
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator
} from '@/components/ui/command'
import { useItems } from '@/hooks/use-data'
import { useUiStore } from '@/store/ui'
import { formatQty } from '@/lib/format'
import { ALL_NAV_ITEMS } from '@/lib/navigation'
import { useDebouncedValue } from '@/hooks/use-debounce'

/** Type-anywhere jump to any item or page. */
export function CommandPalette(): React.JSX.Element {
  const navigate = useNavigate()
  const { paletteOpen, openPalette, closePalette, openItemForm, openMoveForm, setOpenItem } = useUiStore()
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 200)

  // Search the master rather than only what is on screen, capped so a big master does
  // not make every keystroke expensive.
  const { data: itemsResult } = useItems({ search: debouncedSearch || undefined, scope: 'active', limit: 8, sort: 'code' }, paletteOpen)

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'k' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        paletteOpen ? closePalette() : openPalette()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [paletteOpen, openPalette, closePalette])

  const run = (fn: () => void): void => {
    closePalette()
    setSearch('')
    fn()
  }

  return (
    <CommandDialog open={paletteOpen} onOpenChange={(open) => (open ? openPalette() : closePalette())}>
      <CommandInput placeholder="搜索物料或跳转功能页面…" value={search} onValueChange={setSearch} />
      <CommandList>
        <CommandEmpty>未找到结果。</CommandEmpty>

        {!!itemsResult?.items.length && (
          <CommandGroup heading="物料">
            {itemsResult.items.map((item) => (
              <CommandItem
                key={item.id}
                value={`item-${item.code}-${item.name}`}
                onSelect={() => run(() => {
                  navigate('/items')
                  setOpenItem(item.id)
                })}
              >
                <BoxesIcon className="size-3.5" />
                <span className="font-mono text-xs">{item.code}</span>
                <span className="truncate text-muted-foreground">{item.name}</span>
                <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">
                  {formatQty(item.currentStock, item.unit)}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        <CommandSeparator />

        <CommandGroup heading="创建">
          <CommandItem value="new item" onSelect={() => run(() => openItemForm())}>
            <PlusIcon className="size-3.5" />
            新建物料
          </CommandItem>
          <CommandItem value="record movement stock purchase" onSelect={() => run(() => openMoveForm({ direction: 'in' }))}>
            <ShoppingCartIcon className="size-3.5" />
            采购入库
          </CommandItem>
          <CommandItem value="record movement stock ordinary issue" onSelect={() => run(() => openMoveForm({ direction: 'out' }))}>
            <ArrowDownUpIcon className="size-3.5" />
            销售出库 / 其他出库
          </CommandItem>
        </CommandGroup>

        <CommandGroup heading="功能导航">
          {ALL_NAV_ITEMS.map((page) => (
            <CommandItem key={page.to} value={`go ${page.label} ${page.to}`} onSelect={() => run(() => navigate(page.to))}>
              <page.icon className="size-3.5" />
              {page.label}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  )
}
