# StockFlow 项目交接

## 当前状态

StockFlow 是本地运行的 Windows 桌面库存管理软件。阶段二已建立采购、普通出库、冲销和永续加权平均成本闭环。本次完成专用批量库存初始化，数据库版本为 v7。BOM 组装成本和在制品成本仍未实施。

本次交付为源码及技术文档。桌面界面的完整人工操作验收仍待进行，尚未制作本次修改后的 Windows 安装包。不要将专项测试通过视为正式业务库已完成初始化。

## 技术结构

| 位置 | 用途 |
|---|---|
| src/main/db | SQLite 连接、迁移、物料及库存成本数据访问 |
| src/main/lib/cost-math.ts | 定点数量、金额和成本计算 |
| src/main/services | 采购、出库、备份、计划及批量初始化业务 |
| src/main/ipc、src/preload | 主进程接口及类型化桌面桥接 |
| src/shared | 跨进程类型定义 |
| src/renderer/src | React 页面、导航和界面组件 |
| scripts | 临时数据库测试及冒烟脚本 |

技术栈为 Electron 38、React 19、TypeScript、SQLite、electron-vite 和 Bun。库存数量由期初数量与有效流水计算。成本余额保存定点数量和分为单位的金额，单位成本精确至六位小数。

## 本次批量初始化

从适配工作簿的「物料档案」和「期初库存汇总」读取数据，以编码关联。所有仓库汇总为单一库存，不导入采购记录。源码只支持该模板，不提供通用 Excel 导入。

界面入口为左侧「库存初始化」。选择工作簿后，核对类别映射、单位、数量调整和成本。人工覆盖金额须填写依据。点击预览后确认，系统先备份，再在单一事务内创建物料、调用现有成本初始化逻辑并保存批次。已有业务数据、重复编码或重复批次会阻止执行。未知成本可明确保留待初始化，非零库存须补齐成本后才能进行成本出入库。

批次保存来源文件名、SHA-256、盘点日期、原数量、调整数量、最终数量及金额。结果可导出 CSV。v7 迁移只新增批次及明细表，不改写历史数据。

详细操作见 [STOCK_INITIALIZATION.md](STOCK_INITIALIZATION.md)，测试见 [STOCK_INITIALIZATION_TEST_REPORT.md](STOCK_INITIALIZATION_TEST_REPORT.md)。原始财务表及适配工作簿由数据持有人单独保管，未纳入本次源码提交。

## 本地开发

使用 Bun 和支持 node:sqlite、TypeScript 类型剥离及 registerHooks 的 Node 22.23。沿用仓库的 bun.lock。

    bun install --frozen-lockfile
    bun run typecheck
    bun run dev
    bun run build
    bun run smoke

测试脚本可使用 Node 22.23 单独运行。以下示例中的路径需替换为本机适配文件路径。

    node --experimental-strip-types --import ./scripts/cost-test-loader.mjs ./scripts/test-stock-initialization.mjs

设置 STOCKFLOW_INIT_WORKBOOK 环境变量为工作簿绝对路径后，可执行完整 1,152 条测试。未设置时该项测试会跳过。其他成本及迁移测试位于 scripts/test-*.mjs。测试仅使用系统临时目录。

Windows 打包命令为 `bun run dist:win`，配置包含 NSIS 和便携版。打包前应完成界面人工验收。构建成功不代表已生成新的安装包。

## 验证结果

- 批量初始化 7/7 通过，包含实际适配文件、重复执行、文件变化、事务回滚、备份、数量调整及后续采购出库。
- 实际适配文件含 1,152 个物料，盘点数量合计 4,552.75，候选金额合计 187,823.78 元。编码 9180627 的成本保持待初始化。
- 423 个物料需要人工确认类型，3 个单位缺失。完整测试使用明确的测试用映射和单位。
- 成本基础 5/5、采购 7/7、出库 9/9、成本迁移 1/1、迁移版本 8/8、备份恢复 1/1 通过。
- smoke-db、smoke-planning、smoke-packing 通过。TypeScript 主进程及界面检查和 Electron 构建通过。
- 尚未在桌面界面手动完成全流程验收。开发期间没有连接正式业务数据库。

## 数据与恢复

Windows 数据默认位于 `%APPDATA%\StockFlow\data\stockflow.db`，实际路径以设置页为准。备份保存在应用数据目录的 backups 子目录。初始化前自动生成备份，失败时停止写入。备份恢复会在重启时替换数据库，操作前核对备份并保留当前数据副本。

正式初始化前确认 2026-01-04 的盘点日期、数量和成本依据适用。已存在业务数据时不得强行导入。升级前先备份，旧版程序不能直接打开更高版本数据库。回退代码时应使用对应版本的备份副本，避免覆盖已产生的业务数据。

## 后续工作

1. 在独立测试用户数据目录中人工验证文件选择、类别映射、调整、预览、确认和 CSV 导出。
2. 核实缺失单位、未知成本和类型映射，确认后再执行正式初始化。
3. 完成实际试用反馈后，再规划 BOM 组装成本、在制品和部分完工。
4. 需要发布时生成 Windows 安装包和便携版，并在独立环境验证启动、升级、备份和恢复。

## Git 约定

主开发分支为 main，origin 为项目维护仓库，upstream 为原始 StockFlow 仓库。阶段二基线提交为 `604fa2d`。本次变更应提交到 origin，保留阶段二历史。不要提交业务数据库、备份或财务原表。
