export type ItemImportMode = 'create_only' | 'upsert'
export type ItemImportAction = 'create' | 'update' | 'unchanged' | 'skipped' | 'error'

export const ITEM_IMPORT_SHEET = '物料档案'
export const ITEM_IMPORT_HELP_SHEET = '使用说明'
const BASE_IMPORT_HEADERS = [
  '物料编码', '物料名称', '规格型号', '单位', '物料类型', '原始商品类别',
  '备注', '补货预警数量', '供应商', '待分类状态', '待确认单位状态', '清空字段'
] as const

/** 新增的库位信息列；旧版导出模板没有这两列时仍可导入，空白保留原值。 */
export const ITEM_IMPORT_LOCATION_HEADERS = ['库位', '货架'] as const

export const ITEM_IMPORT_HEADERS = [
  ...BASE_IMPORT_HEADERS.slice(0, -1), ...ITEM_IMPORT_LOCATION_HEADERS, '清空字段'
] as const

export const ITEM_IMPORT_REQUIRED_HEADERS = [...BASE_IMPORT_HEADERS] as const

/** 导入时可用「清空字段」显式清空的字段；空白单元格绝不等于清空。 */
export const ITEM_IMPORT_CLEARABLE_FIELDS = ['规格型号', '原始商品类别', '备注', '补货预警数量', '库位', '货架'] as const

/** 模板说明列出的常用计量单位；同时接受数据库中已经存在的单位。 */
export const COMMON_ITEM_UNITS = [
  '个', '件', '台', '套', '盒', '箱', '包', '袋', '卷', '张', '片', '支', '根', '只',
  '瓶', '桶', '罐', '组', '对', '盘', '板', '米', '千克', '克', '升', '毫升'
] as const

export const ITEM_IMPORT_MODE_LABELS: Record<ItemImportMode, string> = {
  create_only: '仅新增',
  upsert: '新增并更新已有物料'
}

export interface ItemImportPreviewRow {
  rowNumber: number
  code: string
  name: string
  action: ItemImportAction
  /** 更新时列出的字段中文名，或错误原因、无变化说明。 */
  message: string
}

export interface ItemImportCounts {
  totalRows: number
  newCount: number
  updateCount: number
  unchangedCount: number
  /** 新增模式跳过已有物料的数，已包含在 unchangedCount 中。 */
  skippedExistingCount: number
  errorCount: number
}

export interface ItemImportPreview {
  token: string
  fileName: string
  fileSha256: string
  mode: ItemImportMode
  sheetName: '物料档案'
  counts: ItemImportCounts
  rows: ItemImportPreviewRow[]
}

export interface ItemImportResult {
  batchId: string
  fileName: string
  fileSha256: string
  mode: ItemImportMode
  importedAt: number
  counts: ItemImportCounts
  backupPath: string
}

export interface ItemExcelExportResult {
  path: string | null
  rowCount: number
}
