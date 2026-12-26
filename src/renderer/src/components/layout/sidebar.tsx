import { NavLink } from 'react-router-dom'
import { BoxesIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { NAV_GROUPS } from '@/lib/navigation'

export function Sidebar(): React.JSX.Element {
  return (
    <aside className="flex w-56 shrink-0 flex-col border-r bg-sidebar">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
        <div className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <BoxesIcon className="size-4" />
        </div>
        <span className="truncate text-sm font-semibold tracking-tight">StockFlow 库存管理</span>
      </div>
      <nav className="min-h-0 flex-1 space-y-4 overflow-y-auto px-2 py-3" aria-label="主导航">
        {NAV_GROUPS.map((group) => (
          <div key={group.title}>
            <p className="px-2.5 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground">{group.title}</p>
            <div className="space-y-0.5">
              {group.items.map((entry) => (
                <NavLink
                  key={entry.to}
                  to={entry.to}
                  end={entry.to === '/'}
                  className={({ isActive }) =>
                    cn(
                      'flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm transition-colors',
                      isActive
                        ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground'
                        : 'text-muted-foreground hover:bg-sidebar-accent/50 hover:text-foreground'
                    )
                  }
                >
                  <entry.icon className="size-4 shrink-0" />
                  <span className="truncate">{entry.label}</span>
                </NavLink>
              ))}
            </div>
          </div>
        ))}
      </nav>
    </aside>
  )
}
