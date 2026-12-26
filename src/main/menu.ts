import { app, Menu, shell, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'

/**
 * The application menu doubles as the keyboard-shortcut surface: every entry that
 * navigates sends a `nav:goto` the renderer turns into a route.
 */
export function buildAppMenu(
  getWindow: () => BrowserWindow | null,
  broadcast: (channel: string, payload: unknown) => void
): Menu {
  const go = (page: string) => () => broadcast('nav:goto', { page })
  const isMac = process.platform === 'darwin'

  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? ([
          {
            label: app.name,
            submenu: [
              { role: 'about' },
              { type: 'separator' },
              { label: '设置…', accelerator: 'Cmd+,', click: go('settings') },
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { type: 'separator' },
              { role: 'quit' }
            ]
          }
        ] as MenuItemConstructorOptions[])
      : []),
    {
      label: '文件',
      submenu: [
        { label: '新建物料…', accelerator: 'CmdOrCtrl+N', click: go('new-item') },
        { label: '记录库存变动…', accelerator: 'CmdOrCtrl+M', click: go('new-move') },
        { type: 'separator' },
        { label: '查看库存登记…', click: () => broadcast('nav:goto', { page: 'items' }) },
        { type: 'separator' },
        ...(isMac ? [] : ([{ label: '设置…', accelerator: 'Ctrl+,', click: go('settings') }] as MenuItemConstructorOptions[])),
        isMac ? { role: 'close' } : { role: 'quit' }
      ]
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
        { type: 'separator' },
        { label: '查找物料…', accelerator: 'CmdOrCtrl+F', click: go('search') },
        { label: '快速搜索…', accelerator: 'CmdOrCtrl+K', click: go('palette') }
      ]
    },
    {
      label: '导航',
      submenu: [
        { label: '库存总览', accelerator: 'CmdOrCtrl+1', click: go('dashboard') },
        { type: 'separator' },
        { label: '物料档案', accelerator: 'CmdOrCtrl+2', click: go('items') },
        { label: 'BOM配方管理', click: go('bom') },
        { label: '供应商管理', click: go('suppliers') },
        { type: 'separator' },
        { label: '采购入库', click: go('purchases') },
        { label: '销售出库', click: go('sales') },
        { label: '组装生产', click: go('assembly') },
        { label: '退料与库存调整', click: go('returns') },
        { type: 'separator' },
        { label: '库存查询', click: go('inventory') },
        { label: '单据管理', click: go('documents') },
        { label: '库存初始化', accelerator: 'CmdOrCtrl+3', click: go('stock-initialization') },
        { label: '库存流水', accelerator: 'CmdOrCtrl+4', click: go('ledger') },
        { type: 'separator' },
        { label: '库存报表', click: go('reports') },
        { label: '设置与备份', accelerator: 'CmdOrCtrl+5', click: go('settings') }
      ]
    },
    {
      label: '视图',
      submenu: [
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: '窗口',
      submenu: [{ role: 'minimize' }, { role: 'zoom' }, ...(isMac ? [{ role: 'front' as const }] : [])]
    },
    {
      label: '帮助',
      submenu: [
        {
          label: '查看日志文件',
          click: () => {
            const win = getWindow()
            if (win) win.webContents.send('nav:goto', { page: 'settings' })
          }
        },
        { label: '了解更多', click: () => void shell.openExternal('https://github.com') }
      ]
    }
  ]

  return Menu.buildFromTemplate(template)
}
