# StockFlow 项目交接

## 当前状态（第二阶段，2026-12-26）

当前版本恢复了完整的业务导航结构，并增加物料档案 Excel 往返导入/导出；仍定位为轻量级本地 Windows 库存与组装成本软件。详细使用见 [WINDOWS-使用说明.md](WINDOWS-使用说明.md)，Excel 导入规则见 [ITEM_IMPORT.md](ITEM_IMPORT.md) 与 [ACCEPTANCE_ITEM_IMPORT.md](ACCEPTANCE_ITEM_IMPORT.md)，上一轮验收见 [ACCEPTANCE_PHASE2.md](ACCEPTANCE_PHASE2.md)，后续生产设计见 [BOM_ASSEMBLY_PLAN.md](BOM_ASSEMBLY_PLAN.md)。

### 已开放且已接成本闭环

- 工作台：库存总览（物料总数、库存总金额、库存预警、待处理单据、快捷入口、近期业务）。
- 基础资料：物料档案、供应商管理（简单档案）。
- 库存业务：采购入库、销售出库（含其他普通出库）。独立页面；单据列表/搜索/成本快照由只读 `documentsRepo` 查询，写入继续复用 `purchaseService`/`issueService`，不重复实现。
- 库存与单据：库存查询、单据管理、库存流水（原成本冲销）、库存初始化（适配工作簿功能保留，不导入历史 Excel）。
- 统计与系统：库存报表、设置与备份。
- 物料档案 Excel：右上角导出带「物料档案」「使用说明」的 .xlsx 模板（14列：原12列+**库位、货架**，位于待确认单位状态与清空字段之间）；导入先校验表头/行、预览新增/更新/无变化/错误；支持「仅新增」「新增并更新」、空白保留原值（含库位/货架）、清空字段列显式清空（`库位|货架`）；旧版12列模板仍兼容，缺列视为空白保留原位置；有错误整批阻止并可导出错误清单 CSV；确认前自动备份、单一事务、失败回滚；v10 `item_import_batches` 记录批次（文件名/SHA-256/模式/五项统计/时间/备份路径）不可改删。只改物料基础字段（含库位/货架）和指定首选供应商关联，库存/成本/历史流水不变。实现位于 `src/main/lib/xlsx.ts`、`services/item-excel.ts`、`services/item-import.ts`、`features/item-import-dialog.tsx`；自动测试 `scripts/test-item-import.mjs`。

### 尚未完成、仅占位（不得宣称已实现）

- BOM 配方管理、组装生产（领料/退料/部分完工/完工入库/成本分配/冲销）、退料与库存调整。独立页面明确「尚未完成 · 暂未开放」，无写入按钮，不产生库存流水。旧 `bom.tsx`、`orders.tsx` 等源码及旧表保留，未作为新业务入口。
- 原生产订单、采购计划、库位、基础资料路由保持关闭并重定向总览；不要把旧入口重新挂出代替正式实现。
- 后续方案及验收场景见 `BOM_ASSEMBLY_PLAN.md`，本轮未实施任何 BOM/组装业务逻辑。

## 数据库与成本

- 当前 schema **v10**：v8 的物料规格/待分类、库存/成本/采购/出库/冲销/初始化表原样保留；v9 追加索引与按物料下推的 `item_stock` 只读视图；v10 只追加 `item_import_batches` 和不可变触发器；不改数量金额，不改已发布 v1–v9 迁移。测试覆盖 v1–v9 升级到 v10。
- 数量四位小数、金额分、单位成本六位，BigInt half-up；按确认顺序结转，历史成本快照不可改；未知成本 pending，禁止负库存，原成本冲销关联保护。
- 正式数据目录 `%APPDATA%\StockFlow\data\stockflow.db`（勿用开发测试写正式库）；备份 `%APPDATA%\StockFlow\backups`；日志 `logs/main.log`。测试用 `STOCKFLOW_TEST_USER_DATA` 指向独立目录。

## 性能（第二阶段的重点之一）

- 诊断与基线：[PERFORMANCE_DIAGNOSIS.md](PERFORMANCE_DIAGNOSIS.md)；优化后：[PERFORMANCE_RESULTS.md](PERFORMANCE_RESULTS.md)。
- 计时日志 `src/main/lib/perf.ts`、`connection.ts`、`main/index.ts`、renderer `hooks/use-perf.ts`；`user-data/logs/main.log` 的 `[perf]` 可查启动、app-ready、page-switch、page-data、每条 IPC 总耗时/DB耗时/SQL次数、单条 SQL≥50ms。基准脚本 `scripts/perf-benchmark.mjs` 与合成夹具 `scripts/perf-fixture.mjs` 只在临时目录跑。
- 关键收益（5000物料/10万流水）：旧 dashboard 23 SQL/632ms 改为当前总览3 SQL/约41ms；库存列表50从167ms→约9ms；库存单查74.7ms→0.37ms；采购/出库确认从约114/123ms→约1ms（仓库层中位数）；首屏隐藏预取移除、搜索防抖、分页50、短 staleTime、写后去重广播。流水极端多列 LIKE 搜索仍约412ms，大表渲染约150ms，本轮按用户要求未深入做 FTS/虚拟列表。

## 构建、测试与交付

- Bun 1.5.0 在 `%LOCALAPPDATA%\Tools\bun\node_modules\bun\bin\bun.exe`（本机 PATH 未永久修改，调用时设置 PATH 或绝对路径）；Node 22.23.2。`bun run build`、`bun run smoke`；便携目录由 Windows PowerShell 5.1 执行带 BOM 的 `scripts/package-win-portable.ps1` 后 `Compress-Archive` 生成。`out/`、`dist/`、`verification/` 不入 Git。
- 最终包：`dist/StockFlow-0.1.0-win-x64/StockFlow.exe` 与 `dist/StockFlow-0.1.0-win-x64.zip`。最终 ZIP SHA-256 见 `ACCEPTANCE_PHASE2.md` 与 git 对应提交。
- 阶段一提交 `ad2d5b9`（诊断报告+计时设施），阶段二 `f7021b3`（性能优化），最终代码/文档提交见 `git log`。远端 origin 为 `https://github.com/jinxinzheng-86/Mini-erpslf`，upstream 为原始 StockFlow。
- 测试：`node --experimental-strip-types --import ./scripts/cost-test-loader.mjs ./scripts/test-xxx.mjs`；成本/迁移/备份/初始化/新增 `test-document-queries` 均通过（初始化真实工作簿1项因未提供跳过）。桌面验证明细和截图在 `verification/phase2/` 与验收记录。
