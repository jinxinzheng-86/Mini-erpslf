import { NavLink } from 'react-router-dom'
import { BoxesIcon, LayoutDashboardIcon, ScrollTextIcon, SettingsIcon, DatabaseIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

export function Sidebar(): React.JSX.Element {
  const nav = [
    { to: '/', label: '库存首页', icon: LayoutDashboardIcon },
    { to: '/items', label: '物料档案', icon: BoxesIcon },
    { to: '/stock-initialization', label: '库存初始化', icon: DatabaseIcon },
    { to: '/ledger', label: '库存流水', icon: ScrollTextIcon },
    { to: '/settings', label: '设置与备份', icon: SettingsIcon }
  ]
  return <aside className="flex w-48 shrink-0 flex-col border-r bg-sidebar">
    <div className="h-12 shrink-0" />
    <nav className="space-y-1 px-2">{nav.map(entry => <NavLink key={entry.to} to={entry.to} end={entry.to === '/'}
      className={({ isActive }) => cn('flex items-center gap-2 rounded-md px-3 py-2 text-sm',
        isActive ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground' : 'text-muted-foreground hover:bg-sidebar-accent/50')}>
      <entry.icon className="size-4" />{entry.label}
    </NavLink>)}</nav>
  </aside>
}
