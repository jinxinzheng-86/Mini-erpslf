# StockFlow 性能诊断报告（第二阶段第一步）

日期：2026-12-26。对象：提交 `9fa419d` 上的可用库存版，保留 v8 数据库和成本规则。本报告只记录诊断与计时设施，不包含业务逻辑修改。

## 一、结论

卡顿的主要来源不是网络或 React 状态库，而是 **Electron 主进程中的同步 SQLite 查询**，尤其是库存视图 `item_stock` 的每次查询都物化全部流水：

1. `item_stock` 用聚合子查询按 `item_id` 分组汇总全部有效流水。SQLite 的 `EXPLAIN QUERY PLAN` 显示，即使只查一个物料 `WHERE item_id = 'perf-item-0'`，也要 `MATERIALIZE m` 并 `SCAN stock_moves`。100,000 条流水时单次“查一个物料库存”约 50–65 ms；采购/出库确认在一笔单据里多次查询库存，主线程合计 80–90 ms。
2. 旧的工作台统计 `dashboard:stats` 一次执行 **23 条 SQL**，其中多项属于已关闭的订单、采购计划、BOM、供应商预警。在 5,000 物料、100,000 流水库上 IPC 总耗时 444 ms（数据库 435 ms），首屏只有等它返回才能完整显示。
3. 首页初次挂载时，**没有打开的命令面板、入库/出库弹窗、物料编辑弹窗也在预取数据**：日志中一次进入首页触发 4 次 `items:list`（分别来自首页、隐藏的物料选择、命令面板、物料弹窗附带请求），还预取 units/locations/racks/packing boxes。大数据量下每次 `items:list` 约 134–161 ms，产生了近 600 ms 的重复查询。
4. `items:list` 每页同时做计数查询和 14 列带供应商/库位/照片/金额的宽表查询；`items` 默认一次取 300 行。5,000 物料库中 IPC 约 140 ms，React 渲染 300 行后页面数据就绪约 397 ms（渲染约 250 ms）。流水页一次 200 行，数据就绪约 142 ms（IPC 57 ms，渲染约 84 ms）。
5. 搜索每次按键都会以新 query key 触发 IPC，没有防抖；`items.search_blob LIKE '%term%'` 是前导通配符全表扫描，流水搜索对 `stock_moves` 的五列做 `lower(...) LIKE`。100,000 流水的搜索仓库层实测 446 ms，界面约 568 ms；输入过程中连续触发会阻塞主线程，用户感觉到卡顿。
6. 未发现定时轮询；`useLiveUpdates`、主题监听、命令面板快捷键均有清理。一次写操作会收到主进程广播和 mutation 手动的重复 invalidation；`useItems`/`useMoves` 无 `staleTime`，快速切页/返回会再次请求相同数据（如返回首页再次调用 `dashboard:stats`）。
7. 长期风险是**所有 node:sqlite 调用都在主进程同步执行**，会阻塞窗口事件；本轮先通过减少和改写 SQL 解决热点，不贸然把所有业务迁到 worker。`createBackup` 的 `VACUUM INTO` 同样同步，本次未测超大库备份，新单据列表也会先走只读索引查询。

## 二、计时设施

- `src/main/lib/perf.ts`：用 `AsyncLocalStorage` 收集一次 IPC 内的 SQL 次数、累计数据库耗时、最大单条 SQL 耗时；`measuredIpc` 在每条 IPC 返回后写日志，单条 SQL ≥ 50 ms 额外记 `slow-db`。只记录耗时和 SQL 类别，不记录业务数据。
- `src/main/db/connection.ts`：`query`、`queryOne`、`run` 外层统一计时，不改变返回值和事务。
- `src/main/index.ts`：记录进程初始化到主进程就绪、窗口 `ready-to-show` 的耗时。
- `src/renderer/src/hooks/use-perf.ts`：通过新增 `window.api.perf.report`（仅写日志）上报应用可交互、路由切换、首页/物料/流水首屏数据就绪耗时；页面数据计时为组件挂载到数据可用的墙钟时间。

日志关键字：`[perf] startup`、`app-ready`、`page-switch`、`page-data`、`ipc=... total=... db=... queries=...`。日志仍在用户数据目录 `logs/main.log`，不改数据库 schema。

## 三、测量方法

- 基准脚本：`scripts/perf-benchmark.mjs`（Node 22.23.2，系统临时数据库，2 次预热 + 7 次计时，取中位数）；夹具：`scripts/perf-fixture.mjs`（合成物料与已知成本流水，仅用于性能测试）。
- 规模：空库；中型 1,000 物料 / 20,000 条流水；大型 5,000 物料 / 100,000 条流水。每个合成物料 15 笔入库、5 笔出库，最终数量 25、余额 2500 分、已就绪成本。
- 便携版桌面测量：用性能版临时发行目录 + `STOCKFLOW_TEST_USER_DATA` 指向独立目录，实际 Electron 窗口完成引导、点击侧栏、经 `window.api` 提交入库/出库；计时读取自该测试库 `logs/main.log` 与只读 SQLite。
- 机器为 Windows x64，存在冷缓存/杀毒扫描噪声；空库冷启动观测到 1.55 s，重打包后第一次曾出现 12.94 s 离群值，随后热启动 1.43 s，因此下表的“启动”还附注测得的范围，优化后复测要用相同方法多次测量。

原始结果：`verification/phase2/perf-baseline.json`、`perf-baseline.txt`、`empty-prod2/logs/main.log`、`large-fixture/logs/main.log`（位于仓库同级验收目录，不入 Git）。

## 四、优化前仓库层基线（中位数，毫秒）

| 操作 | 空库 | 1,000 物料 / 20,000 流水 | 5,000 物料 / 100,000 流水 |
|---|---:|---:|---:|
| 旧工作台 `dashboard:stats` | 2.12 | 153.30 | 631.66 |
| 库存列表，limit 50 | 0.65 | 41.53 | 166.57 |
| 库存列表，limit 300（旧物料页） | 0.54 | 43.31 | 144.03 |
| 库存列表，offset 2500 | 0.54 | 63.45 | 152.89 |
| 按编码搜索库存 | 0.82 | 41.25 | 141.48 |
| 按名称搜索库存 | 0.65 | 30.15 | 153.23 |
| 流水列表，limit 200 | 0.21 | 10.99 | 50.16 |
| 流水分页中按编码搜索 | 0.57 | 97.67 | 445.64 |
| 单物料读取 `itemsRepo.get` | 0.23 | 18.27 | 74.70 |
| 采购 draft + confirm 合计 | 1.13 | 22.69 | 114.76 |
| 其中采购 confirm | 0.79 | 22.32 | 114.40 |
| 出库 draft + confirm 合计 | 1.37 | 25.15 | 123.21 |
| 其中出库 confirm | 1.01 | 24.70 | 122.81 |

相同大型库带 SQL 聚合计数：`dashboard` 调用 23 条 SQL、累计 598.7 ms、最慢 91.3 ms；`itemsRepo.list(50)` 2 条 SQL、200.3 ms、最慢 114.4 ms；`movesRepo.list(200)` 2 条 SQL、54.7 ms；流水搜索 2 条 SQL、567 ms、最慢 288.6 ms。空库统计 2–4 ms，说明热点随物料/流水线性放大，主要是 SQL 结构不是 SQLite 文件 I/O。

## 五、优化前桌面实测（便携计时版，独立测试库）

### 空库
- 首次观测：`main-ready` 1210 ms，`window-visible` 1554 ms，渲染 `app-ready` 422 ms；完成首次引导后首页首次数据就绪 65.7 ms。空库上各查询均低于 4 ms。
- 热启动复测：`main-ready` 973 ms，`window-visible` 1435 ms，`app-ready` 664 ms；重新打包后的第一次冷缓存 `window-visible` 12.94 s 为离群值，需与稳态区分。
- 空库物料/流水/设置页面切换事件 7–62 ms；数据就绪 13–38 ms（除首次首页受引导后重新挂载影响）。

### 5,000 物料 / 100,000 流水
- 启动：`main-ready` 1026 ms，`window-visible` 1335 ms，渲染 `app-ready` 403 ms。
- 完成引导进入首页：页面数据就绪 **600.6 ms**；`dashboard:stats` IPC 444 ms / DB 434.8 ms / 23 SQL / 单条最慢 68.2 ms；另外 3 次 `items:list` 各 140.2 / 134.4 / 161.3 ms（隐藏弹窗预取），units/locations/racks/boxes 附加 IPC。
- 点击「物料档案」路由事件 12.9 ms；`items:list` IPC 143.4 ms / DB 140.2 ms / 返回 300 行；页面数据与 300 行渲染完成 397.0 ms。
- 点击「库存流水」路由事件 38.7 ms；`moves:list` IPC 57.2 ms / DB 55.5 ms / 200 行；页面数据就绪 141.5 ms。
- 「设置与备份」路由事件 15.4 ms；返回首页路由事件 3.9 ms（命中缓存先显示），后台再次 `dashboard:stats` 524.4 ms。
- 提交实测（大型库、真实渲染进程 API）：采购 `createDraft` 的 IPC 1.2 ms、`confirm` 的 IPC **90.6 ms**（DB 89.9 ms、12 条 SQL、单条最慢 48.0 ms），渲染端 draft 2.3 ms + confirm 92.3 ms；普通出库 `createDraft` IPC 0.6 ms、`confirm` IPC **81.4 ms**（DB 80.6 ms、11 条 SQL、单条最慢 40.6 ms），渲染端 draft 1.9 ms + confirm 82.9 ms。

## 六、下一步优化顺序（经测量支持）

1. **先改库存读取路径**：为单物料/列表增加基于 `stock_moves(item_id, voided_at, direction, qty)` 的有效索引或专用聚合查询，避免视图无条件汇总 100k 行；可追加 v9 迁移调整视图/索引，保留 v8 表结构及数据，并用 EXPLAIN 验证 `item_id` 可下推。
2. **首页统计减负**：当前可用总览只算需要的物料数、库存值、预警数、待处理单据、近期业务；旧 BOM/订单/采购计划统计不参与新界面。必要时拆成少量聚合 SQL。
3. **弹窗/面板懒取数**：CommandPalette、MoveFormDialog、ItemFormDialog 未打开时 `enabled: false`，避免首屏额外 `items:list` 和字典请求。
4. **搜索防抖与分页**：物料、库存、流水搜索 200–300 ms 防抖；库存页每页 50；缩短表格列数/每页行数；为流水按日期排序加覆盖索引，为单据日期列表加索引。
5. **缓存与失效精确化**：为稳定的库存/流水查询加短 `staleTime`，依赖变更仍主动失效；去重 mutation 后广播与手动的重复失效。
6. 若仍有一帧长任务，再评估将只读聚合放到只读连接/worker；本阶段优先保持同步业务语义不变。

回归门槛：上述自动测试全部通过；大型夹具 `dashboard:stats`、列表、搜索与提交显著下降且数值与优化前一致；空库无明显退化；实际打包便携版独立测试库复验采购、销售、冲销、备份恢复、重开持久化与旧入口关闭。
