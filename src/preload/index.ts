import { contextBridge, ipcRenderer } from 'electron'
import type { StockFlowApi } from '@shared/api'

/**
 * The only bridge between the renderer and Node. Every method is an explicit, named
 * channel — the renderer can never reach `ipcRenderer` or `require` directly.
 */
function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T): void => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const invoke = <T>(channel: string, ...args: unknown[]): Promise<T> => ipcRenderer.invoke(channel, ...args)

const api: StockFlowApi & { theme: { set: (theme: 'light' | 'dark' | 'system') => void } } = {
  app: {
    info: () => invoke('app:info'),
    openExternal: (url) => invoke('app:openExternal', url),
    showItemInFolder: (path) => invoke('app:showItemInFolder', path),
    revealLogs: () => invoke('app:revealLogs'),
    relaunch: () => invoke('app:relaunch')
  },

  perf: {
    report: (entry) => invoke('perf:report', entry)
  },

  settings: {
    get: () => invoke('settings:get'),
    update: (patch) => invoke('settings:update', patch),
    completeOnboarding: (payload) => invoke('settings:completeOnboarding', payload)
  },

  suppliers: {
    list: (search) => invoke('suppliers:list', search),
    get: (id) => invoke('suppliers:get', id),
    create: (input) => invoke('suppliers:create', input),
    update: (id, patch) => invoke('suppliers:update', id, patch),
    remove: (id) => invoke('suppliers:remove', id),
    itemCount: (id) => invoke('suppliers:itemCount', id),
    detail: (id) => invoke('suppliers:detail', id),
    exportPartsCsv: (id) => invoke('suppliers:exportPartsCsv', id)
  },

  issues: {
    createDraft: (input) => invoke('issues:createDraft', input),
    confirm: (id) => invoke('issues:confirm', id),
    reverse: (id, reason) => invoke('issues:reverse', id, reason)
  },

  purchases: {
    createDraft: (input) => invoke('purchases:createDraft', input),
    confirm: (id) => invoke('purchases:confirm', id)
  },

  stockInitialization: {
    choose: () => invoke('stockInitialization:choose'),
    review: (token, edits) => invoke('stockInitialization:review', token, edits),
    execute: (token, edits, allowPending) => invoke('stockInitialization:execute', token, edits, allowPending),
    exportReport: (batchId) => invoke('stockInitialization:exportReport', batchId)
  },

  costs: {
    classify: () => invoke('costs:classify'),
    initialize: (input) => invoke('costs:initialize', input)
  },

  items: {
    pendingCategories: () => invoke('items:pendingCategories'),
    classifyPending: (category, type) => invoke('items:classifyPending', category, type),
    list: (query) => invoke('items:list', query),
    detail: (id) => invoke('items:detail', id),
    get: (id) => invoke('items:get', id),
    byCode: (code) => invoke('items:byCode', code),
    create: (input) => invoke('items:create', input),
    update: (id, patch) => invoke('items:update', id, patch),
    setArchived: (id, archived) => invoke('items:setArchived', id, archived),
    remove: (id) => invoke('items:remove', id),
    locations: () => invoke('items:locations'),
    racks: () => invoke('items:racks'),
    units: () => invoke('items:units'),
    stockAsOf: (at) => invoke('items:stockAsOf', at),
    exportCsv: () => invoke('items:exportCsv'),
    exportExcelTemplate: () => invoke('items:exportExcelTemplate'),
    importChoose: (mode) => invoke('items:importChoose', mode),
    importSetMode: (token, mode) => invoke('items:importSetMode', token, mode),
    importExecute: (token) => invoke('items:importExecute', token),
    importExportErrors: (token) => invoke('items:importExportErrors', token),

    suppliers: (itemId) => invoke('items:suppliers', itemId),
    attachSupplier: (itemId, supplierId, details) => invoke('items:attachSupplier', itemId, supplierId, details),
    updateSupplierLink: (linkId, patch) => invoke('items:updateSupplierLink', linkId, patch),
    detachSupplier: (linkId) => invoke('items:detachSupplier', linkId),
    setPreferredSupplier: (itemId, supplierId) => invoke('items:setPreferredSupplier', itemId, supplierId),
    createAndAttachSupplier: (itemId, supplier, details) =>
      invoke('items:createAndAttachSupplier', itemId, supplier, details),

    photo: (itemId) => invoke('items:photo', itemId),
    setPhoto: (input) => invoke('items:setPhoto', input),
    removePhoto: (itemId) => invoke('items:removePhoto', itemId)
  },

  editables: {
    packingBoxes: {
      list: (includeArchived) => invoke('editables:boxes:list', includeArchived),
      create: (input) => invoke('editables:boxes:create', input),
      update: (id, patch) => invoke('editables:boxes:update', id, patch),
      remove: (id) => invoke('editables:boxes:remove', id),
      reorder: (orderedIds) => invoke('editables:boxes:reorder', orderedIds),
      itemsIn: (id) => invoke('editables:boxes:itemsIn', id)
    }
  },

  bom: {
    list: (fgItemId) => invoke('bom:list', fgItemId),
    explode: (fgItemId, qty) => invoke('bom:explode', fgItemId, qty),
    addLine: (input) => invoke('bom:addLine', input),
    updateLine: (id, patch) => invoke('bom:updateLine', id, patch),
    removeLine: (id) => invoke('bom:removeLine', id),
    replaceFor: (fgItemId, lines) => invoke('bom:replaceFor', fgItemId, lines),
    copyFrom: (sourceFgItemId, targetFgItemId) => invoke('bom:copyFrom', sourceFgItemId, targetFgItemId),
    exportCsv: () => invoke('bom:exportCsv')
  },

  orders: {
    list: (query) => invoke('orders:list', query),
    get: (id) => invoke('orders:get', id),
    create: (input) => invoke('orders:create', input),
    update: (id, patch) => invoke('orders:update', id, patch),
    setStatus: (id, status) => invoke('orders:setStatus', id, status),
    remove: (id) => invoke('orders:remove', id),
    plan: (id) => invoke('orders:plan', id),
    plan_get: (id) => invoke('orders:plan_get', id),
    planHistory: (id) => invoke('orders:planHistory', id),
    issueMaterial: (id, only) => invoke('orders:issueMaterial', id, only),
    bookProduction: (id, qty, remarks) => invoke('orders:bookProduction', id, qty, remarks),
    exportPlanCsv: (id) => invoke('orders:exportPlanCsv', id),
    packing: (id) => invoke('orders:packing', id),
    weight: (id) => invoke('orders:weight', id),
    pickList: (id) => invoke('orders:pickList', id),
    exportPickListCsv: (id) => invoke('orders:exportPickListCsv', id)
  },

  moves: {
    list: (query) => invoke('moves:list', query),
    create: (input) => invoke('moves:create', input),
    createMany: (inputs) => invoke('moves:createMany', inputs),
    void: (id, reason) => invoke('moves:void', id, reason),
    exportCsv: (query) => invoke('moves:exportCsv', query)
  },

  purchasing: {
    suggestions: () => invoke('purchasing:suggestions'),
    exportCsv: () => invoke('purchasing:exportCsv')
  },

  locations: {
    summaries: () => invoke('locations:summaries'),
    rename: (from, to) => invoke('locations:rename', from, to)
  },

  dashboard: {
    stats: () => invoke('dashboard:stats'),
    overview: () => invoke('dashboard:overview')
  },

  documents: {
    list: (query) => invoke('documents:list', query),
    get: (kind, id) => invoke('documents:get', kind, id)
  },

  reports: {
    inventory: () => invoke('reports:inventory')
  },

  backup: {
    list: () => invoke('backup:list'),
    create: () => invoke('backup:create'),
    choose: () => invoke('backup:choose'),
    restore: (path) => invoke('backup:restore', path),
    exportJson: () => invoke('backup:exportJson'),
    revealFolder: () => invoke('backup:revealFolder')
  },

  on: {
    dataChanged: (cb) => subscribe('data:changed', cb),
    navigate: (cb) => subscribe('nav:goto', cb)
  },

  theme: {
    set: (theme) => ipcRenderer.send('theme:set', theme)
  }
}

contextBridge.exposeInMainWorld('api', api)
