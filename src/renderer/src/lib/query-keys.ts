import type { DocumentQuery, ItemQuery, MoveQuery, OrderQuery } from '@shared/types'

/** Single source of truth for cache keys, so invalidation stays predictable. */
export const qk = {
  appInfo: ['app', 'info'] as const,
  settings: ['settings'] as const,
  suppliers: (search?: string) => ['suppliers', search ?? ''] as const,
  suppliersRoot: ['suppliers'] as const,
  supplierDetail: (id: string) => ['suppliers', 'detail', id] as const,
  editablesBoxes: ['editables', 'boxes'] as const,
  editablesBoxItems: (id: string) => ['editables', 'boxes', 'items', id] as const,
  items: (query: ItemQuery) => ['items', 'list', query] as const,
  itemsRoot: ['items'] as const,
  item: (id: string) => ['items', 'detail', id] as const,
  itemLocations: ['items', 'locations'] as const,
  itemRacks: ['items', 'racks'] as const,
  itemSuppliers: (itemId: string) => ['items', 'suppliers', itemId] as const,
  itemUnits: ['items', 'units'] as const,
  stockAsOf: (at: number) => ['items', 'as-of', at] as const,
  bom: (fgItemId?: string) => ['bom', fgItemId ?? 'all'] as const,
  bomRoot: ['bom'] as const,
  explode: (fgItemId: string, qty: number) => ['bom', 'explode', fgItemId, qty] as const,
  orders: (query: OrderQuery) => ['orders', 'list', query] as const,
  ordersRoot: ['orders'] as const,
  order: (id: string) => ['orders', 'detail', id] as const,
  plan: (id: string) => ['plans', 'live', id] as const,
  planHistory: (id: string) => ['plans', 'history', id] as const,
  plansRoot: ['plans'] as const,
  packing: (id: string) => ['orders', 'packing', id] as const,
  weight: (id: string) => ['orders', 'weight', id] as const,
  pickList: (id: string) => ['orders', 'pick-list', id] as const,
  moves: (query: MoveQuery) => ['moves', 'list', query] as const,
  movesRoot: ['moves'] as const,
  purchasing: ['purchasing'] as const,
  locationSummaries: ['locations', 'summaries'] as const,
  // 根键同时覆盖旧统计与当前总览，现有 mutation 的 invalidate 无需逐处修改。
  stats: ['dashboard'] as const,
  overview: ['dashboard', 'overview'] as const,
  documents: (query: DocumentQuery) => ['documents', 'list', query] as const,
  document: (kind: string, id: string) => ['documents', 'detail', kind, id] as const,
  documentsRoot: ['documents'] as const,
  reportsRoot: ['reports'] as const,
  inventoryReport: ['reports', 'inventory'] as const,
  backups: ['backups'] as const
}

/**
 * Which query roots a change event invalidates. Stock is derived from the ledger and
 * commitments come from plans, so a movement or a plan touches far more of the screen
 * than it looks like it should — these lists are deliberately generous.
 */
export const INVALIDATION_MAP: Record<string, readonly (readonly string[])[]> = {
  items: [['items'], ['bom'], ['purchasing'], ['locations'], ['dashboard'], ['orders'], ['plans'], ['editables'], ['documents'], ['reports']],
  suppliers: [['suppliers'], ['items'], ['purchasing'], ['plans']],
  purchasing: [['purchasing'], ['suppliers'], ['dashboard']],
  editables: [['editables'], ['items'], ['orders']],
  bom: [['bom'], ['orders'], ['plans'], ['dashboard']],
  orders: [['orders'], ['plans'], ['items'], ['purchasing'], ['dashboard']],
  moves: [['moves'], ['items'], ['orders'], ['plans'], ['purchasing'], ['locations'], ['dashboard'], ['documents'], ['reports']],
  plans: [['plans'], ['orders'], ['items'], ['purchasing'], ['dashboard']],
  settings: [['settings']],
  all: [
    ['items'], ['suppliers'], ['bom'], ['orders'], ['moves'], ['plans'],
    ['purchasing'], ['locations'], ['editables'], ['dashboard'], ['settings'], ['documents'], ['reports']
  ]
}
