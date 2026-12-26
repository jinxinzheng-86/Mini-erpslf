import {
  ArrowDownUpIcon,
  ArrowUpIcon,
  BarChart3Icon,
  BoxesIcon,
  ClipboardListIcon,
  DatabaseIcon,
  FactoryIcon,
  LayoutDashboardIcon,
  ScrollTextIcon,
  SearchIcon,
  SettingsIcon,
  ShoppingCartIcon,
  TruckIcon
} from 'lucide-react'

export interface NavEntry {
  to: string
  label: string
  icon: typeof LayoutDashboardIcon
}

export interface NavGroup {
  title: string
  items: NavEntry[]
}

/** 左侧导航唯一来源，菜单和命令面板共用，保持入口一致。 */
export const NAV_GROUPS: NavGroup[] = [
  {
    title: '工作台',
    items: [{ to: '/', label: '库存总览', icon: LayoutDashboardIcon }]
  },
  {
    title: '基础资料',
    items: [
      { to: '/items', label: '物料档案', icon: BoxesIcon },
      { to: '/bom', label: 'BOM配方管理', icon: FactoryIcon },
      { to: '/suppliers', label: '供应商管理', icon: TruckIcon }
    ]
  },
  {
    title: '库存业务',
    items: [
      { to: '/purchases', label: '采购入库', icon: ShoppingCartIcon },
      { to: '/sales', label: '销售出库', icon: ArrowUpIcon },
      { to: '/assembly', label: '组装生产', icon: FactoryIcon },
      { to: '/returns', label: '退料与库存调整', icon: ArrowDownUpIcon }
    ]
  },
  {
    title: '库存与单据',
    items: [
      { to: '/inventory', label: '库存查询', icon: SearchIcon },
      { to: '/documents', label: '单据管理', icon: ClipboardListIcon },
      { to: '/ledger', label: '库存流水', icon: ScrollTextIcon },
      { to: '/stock-initialization', label: '库存初始化', icon: DatabaseIcon }
    ]
  },
  {
    title: '统计与系统',
    items: [
      { to: '/reports', label: '库存报表', icon: BarChart3Icon },
      { to: '/settings', label: '设置与备份', icon: SettingsIcon }
    ]
  }
]

export const ALL_NAV_ITEMS: NavEntry[] = NAV_GROUPS.flatMap((group) => group.items)
