import { NavLink } from 'react-router-dom'
import {
  BoxesIcon,
  ClipboardListIcon,
  ClipboardCheckIcon,
  FactoryIcon,
  LayoutDashboardIcon,
  ListIcon,
  MapPinIcon,
  ScrollTextIcon,
  SettingsIcon,
  ShoppingCartIcon,
  TruckIcon
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { useStats } from '@/hooks/use-data'

/**
 * Navigation mirrors the workbook's sheets, because that is the mental model the user
 * already has — Items, BOM, Orders, Material Log — with the two derived sheets replaced
 * by the things they were really for: Purchasing and Locations.
 */
export function Sidebar(): React.JSX.Element {
  const { data: stats } = useStats()

  const nav = [
    { to: '/', label: "仪表盘", icon: LayoutDashboardIcon, end: true },
    { to: '/items', label: "物料", icon: BoxesIcon, badge: stats?.belowReorderCount, badgeTone: 'warning' as const },
    { to: '/stock-initialization', label: "库存初始化", icon: ClipboardCheckIcon },
    { to: '/bom', label: "物料清单", icon: FactoryIcon },
    { to: '/orders', label: "订单", icon: ClipboardListIcon, badge: stats?.openOrderCount },
    { to: '/ledger', label: "库存流水", icon: ScrollTextIcon },
    {
      to: '/purchasing',
      label: "采购计划",
      icon: ShoppingCartIcon,
      badge: stats?.totalShortageLines,
      badgeTone: 'destructive' as const
    },
    { to: '/locations', label: "库位", icon: MapPinIcon },
    { to: '/suppliers', label: "供应商", icon: TruckIcon },
    { to: '/editables', label: "基础资料", icon: ListIcon }
  ]

  return (
    <aside className="flex w-56 shrink-0 flex-col border-r bg-sidebar">
      {/* Space for the traffic lights on macOS, where the title bar is hidden. */}
      <div className="h-12 shrink-0" />
      <nav className="flex-1 space-y-0.5 px-2">
        {nav.map((entry) => (
          <NavLink
            key={entry.to}
            to={entry.to}
            end={entry.end}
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
            <span className="flex-1 truncate">{entry.label}</span>
            {!!entry.badge && entry.badge > 0 && (
              <Badge
                variant={entry.badgeTone === 'destructive' ? 'destructive' : entry.badgeTone === 'warning' ? 'warning' : 'muted'}
                className="h-4 min-w-4 justify-center px-1 text-[10px]"
              >
                {entry.badge > 99 ? '99+' : entry.badge}
              </Badge>
            )}
          </NavLink>
        ))}
      </nav>
      <div className="p-2">
        <NavLink
          to="/settings"
          className={({ isActive }) =>
            cn(
              'flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm transition-colors',
              isActive
                ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground'
                : 'text-muted-foreground hover:bg-sidebar-accent/50 hover:text-foreground'
            )
          }
        >
          <SettingsIcon className="size-4" />
          设置
        </NavLink>
      </div>
    </aside>
  )
}
