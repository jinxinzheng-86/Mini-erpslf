import type { ItemWithStock } from '@shared/types'
import { ITEM_TYPES } from '@shared/types'
import {
  COMMON_ITEM_UNITS, ITEM_IMPORT_CLEARABLE_FIELDS, ITEM_IMPORT_HEADERS, ITEM_IMPORT_HELP_SHEET, ITEM_IMPORT_SHEET
} from '@shared/item-import'
import type { XlsxSheet } from '../lib/xlsx'
import { writeXlsx } from '../lib/xlsx'
import { itemsRepo } from '../db/items'

/** 从当前物料档案生成可往返编辑的模板：第一行固定表头，第二行起为现有物料。 */
export function itemTemplateSheets(items: ItemWithStock[]): XlsxSheet[] {
  const rows: (string | number)[][] = [[...ITEM_IMPORT_HEADERS]]
  for (const item of items) {
    rows.push([
      item.code, item.name, item.specification ?? '', item.unit,
      ITEM_TYPES.find((type) => type.value === item.type)?.label ?? item.type,
      item.sourceCategory ?? '', item.notes ?? '', item.reorderLevel,
      item.supplierName ?? '', item.categoryPending ? '是' : '否', item.unitPending ? '是' : '否',
      item.location ?? '', item.rack ?? '', ''
    ])
  }
  const help: (string | number)[][] = [
    ['StockFlow 物料档案导入模板 — 使用说明'],
    ['本模板只处理物料基础资料（包括库位、货架信息），不处理库存初始化、期初数量、库存数量、平均成本、历史流水或采购记录。'],
    ['请在「' + ITEM_IMPORT_SHEET + '」工作表第 2 行起编辑；不要修改或删除第 1 行表头。导出文件已包含当前全部物料，可修改后直接重新导入。'],
    ['只按物料编码匹配（忽略首尾空格和英文大小写），不会按名称或规格自动匹配已有物料。'],
    [''],
    ['字段', '含义与规则', '必填 / 默认值', '允许值 / 空白处理'],
    ['物料编码', '唯一标识；新增或更新的匹配键。', '每一有效行必填', '文本；不能为空；同一文件内不能重复（多行重复则这些行都报错）。不支持改已有编码。'],
    ['物料名称', '物料名称。', '选填', '新增留空默认用编码；更新留空保留原名。名称不能通过清空字段删除。'],
    ['规格型号', '规格 / 型号。', '选填', '更新空格留原值；如需清空，在「清空字段」写：规格型号。'],
    ['单位', '计量单位。', '新增留空用设置默认单位并标记单位待确认；更新留空保留。', '只允许常用单位或数据库已有单位。允许值：' + COMMON_ITEM_UNITS.join('、') + '（以及当时数据库中已有的单位文本）。'],
    ['物料类型', '六种物料类型之一。', '新增留空 = 原材料占位且待分类；更新留空保留当前类型。', '可填：' + ITEM_TYPES.map(t => t.label + '(' + t.value + ')').join('、') + '。也接受纯代码；其他值整行报错。'],
    ['原始商品类别', '来源类别，供以后分类参考，不自动推断类型。', '选填', '更新空格留原值；清空字段写：原始商品类别。'],
    ['备注', '物料的自由文本备注。', '选填', '更新空格留原值；清空字段写：备注。'],
    ['库位', '物料存放的库区 / 仓库 / 位置，可自由填写中文、字母、数字及常见分隔符。', '选填；新增留空 = 无库位；更新留空保留原库位。', '更新时如需清空库位，在「清空字段」写：库位。空库位不会根据货架自动推断。'],
    ['货架', '库位内的具体货架 / 层位 / 货位编号。', '选填；新增留空 = 无货架；更新留空保留原货架。', '更新时如需清空货架，在「清空字段」写：货架。'],
    ['补货预警数量', '低于或等于补货点时提醒的阈值；0 表示不提醒。', '新增留空 = 0；更新留空保留。', '非负数，最多 4 位小数，可写 0；如需清除并回到 0，在「清空字段」写：补货预警数量。'],
    ['供应商', '首选供应商名称。', '选填', '必须是供应商管理中已有的名称（不区分大小写）。更新非空时仅把该供应商设为首选；空白保留原值；不支持通过导入清空供应商，请到物料档案编辑。'],
    ['待分类状态', '表示类型仍是临时占位、仍需人工确认。', '新增留空：类型留空则为“是”，否则“否”；更新留空保留。', '仅允许：是、否。填写“否”视为已确认分类；填写“是”保留待分类。'],
    ['待确认单位状态', '表示单位仍待人工确认。', '新增留空：单位填写了具体值为“否”，单位留空为“是”；更新填写了合法单位且状态留空则视为“否”，其余留空保留。', '仅允许：是、否。'],
    ['清空字段', '仅用于已有物料显式清空可空字段；而不是靠空白单元格猜测。', '选填，默认不清空任何字段', '可填一个或多个：' + ITEM_IMPORT_CLEARABLE_FIELDS.join('、') + '；多个用竖线 | 分隔，例如：规格型号|备注。空白行如同不填。若同一字段本行又有非空新值，以清空字段为准（如补货预警数量清为0）。'],
    [''],
    ['导入模式', '仅新增：只创建不存在的编码，已有物料完全不改。新增并更新：创建新编码，同时更新已有物料的基础字段。'],
    ['安全规则', '空白默认不覆盖已有值。导入只修改物料档案基础字段及明确指定的首选供应商关联；库存数量、库存金额、平均成本、期初、历史流水、成本快照和冲销记录均不改动。导入确认前自动备份，写入在单一事务完成，任一行错误或有错误则不执行整批。'],
    ['重复导入', '同一文件再次导入时按编码匹配，不会重复创建物料；已是最新数据的行计入无变化。'],
    ['错误处理', '出现错误时整批不导入。预览可导出错误清单 CSV；按提示在 Excel 修改后重新选择文件导入。']
  ]
  return [
    { name: ITEM_IMPORT_SHEET, rows, widths: [18, 24, 20, 10, 14, 18, 32, 16, 24, 14, 18, 16, 12, 22], header: true },
    { name: ITEM_IMPORT_HELP_SHEET, rows: help, widths: [20, 86, 30, 108] }
  ]
}

/** 导出当前全部物料为可编辑模板（含已归档物料，避免以后重新导入误判成新编码）。 */
export function exportItemTemplate(path: string): number {
  const items = itemsRepo.exportAll()
  writeXlsx(path, itemTemplateSheets(items))
  return items.length
}
