# StockFlow 项目交接

## 当前交付状态（2026-12-26）

当前交付是可在 Windows x64 上直接运行的免安装便携目录和 ZIP。用户操作见 [WINDOWS-使用说明.md](WINDOWS-使用说明.md)；后续备选路线见 [PROJECT_ROADMAP.md](PROJECT_ROADMAP.md)，当前阶段不进入 3B。

- 数据库版本 v8。仅在已确认成本的流程中开放新建物料、采购入库、普通出库、库存与金额查询、库存流水查询与冲销、备份恢复。
- 新增物料规格型号、来源类别、待分类标记、批量分类、库存首页金额与数量总览及排序。
- 侧边栏、系统菜单、命令面板、路由已关闭 BOM、生产订单、采购计划、库位、供应商、基础资料入口；旧页面源码、旧数据表和历史数据保留未删除。旧业务接口仍存在但不再是日常入口。
- 通用入库表单仅开放采购入库，普通出库仅开放销售出库/其他出库；二者都写成本余额。旧生产领料、生产入库等未接入成本闭环的入口不开放。
- 库存流水冲销后按关联反向流水显示原记录已冲销，且不再提供重复冲销按钮。
- 便携版使用 Electron 自带运行时，不包含数据库。正式数据在 `%APPDATA%\StockFlow\data\stockflow.db`，首次正常启动创建全新空库。

## 构建

项目脚本需要 Bun。本机 Bun 1.5.0 安装在 `%LOCALAPPDATA%\Tools\bun\node_modules\bun\bin\bun.exe`，可从用户级安装位置调用；Node 22.23.2 与仓库已有依赖可用于直接跑测试。

    bun run typecheck
    bun run build
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/package-win-portable.ps1
    Compress-Archive -LiteralPath dist\StockFlow-0.1.0-win-x64 -DestinationPath dist\StockFlow-0.1.0-win-x64.zip

`scripts/package-win-portable.ps1` 为带 BOM 的 UTF-8，供 Windows PowerShell 5.1 执行。它复制 `node_modules/electron/dist`、`out` 和运行依赖到便携目录并复制使用说明。`out/`、`dist/` 均不入 Git。未生成 NSIS 安装包。

## 验证

自动测试：成本基础、采购、出库冲销、成本迁移、迁移版本、备份恢复、库存初始化专项；另跑 smoke-db/planning/packing。库存初始化完整 1,152 项真实工作簿测试未在本机执行（没有提供工作簿）。详见交付时的验收记录及 `verification` 目录。

桌面验收：使用 `STOCKFLOW_TEST_USER_DATA` 指向独立测试目录启动便携版，通过实际界面完成新建物料、两次采购、一次采购（出库后再入库）、普通出库、出库与采购冲销、库存流水查询、关闭重开、手动备份、恢复并重启。正式默认数据库未写入任何测试数据。所有测试不处理历史 Excel。

## 数据与精度

采购按确认时数量与单价入账，出库按确认时加权平均成本结转，历史成本快照不因后续采购价格改变。数量最多四位小数，金额以分存储，单位成本六位小数，核心计算使用 BigInt 定点。已确认单据、成本快照和流水不可直接改删，错误通过冲销处理。未知成本仍保持 pending，非零库存须先按依据初始化成本。

## Git

主分支 main，origin 为 `https://github.com/jinxinzheng-86/Mini-erpslf`，upstream 为原始 StockFlow 项目。阶段二基线 `604fa2d`，批量初始化提交 `2db7cdc`；本次 v8 收尾及可用版交付提交见 `git log`。不要提交业务数据库、备份、财务原表、`verification/`、`out/` 或 `dist/`。
