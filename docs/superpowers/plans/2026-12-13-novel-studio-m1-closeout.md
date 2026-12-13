# Novel Studio M1 收尾记录（2026-12-13）

> 范围：Task 14 — 集成冒烟、文档、收尾。基线 `1988b64`（`feat/m1-foundation`）。
> 环境：Windows 11，Node v24.22.3，npm workspaces，Electron 33。

## 门禁结果

| 命令 | 结果 |
| --- | --- |
| `npm run typecheck` | 4 个 workspace 全部 0 错误 |
| `npm test` | 28 个测试文件、285 个测试全部通过（core 24 / server 171 / ui 90） |
| `npm run lint` | 0 错误 |
| `npm run build` | electron-vite 构建 main / preload / renderer 成功 |

## 集成测试

新增 `packages/server/src/integration/m1Flow.test.ts`，使用临时工作区与临时库文件，注入
`FakeAiProvider` 的 `resolveAi`，覆盖：

1. 创建并打开项目 A；intake 任务轮询到 `done`，输出通过 `BlueprintIntakeSchema` 校验。
2. generate 任务轮询到 `done`；`BlueprintRepository.get()` 含实体、锚点、规划项。
3. 批准全部 `must` 锚点后 `approve()`；`approved === true`，`audit_log` 有 plan/approve 行。
4. 关闭 A、创建并打开 B；B 的蓝图为空，A 的数据库行数不变（只读连接核对）。
5. 重新打开 A；`approved` 与实体/锚点 ID 保持不变。
6. `usage_ledger` 中项目 A 有 2 条 `blueprint` 用量（intake + generate），项目 B 为 0；
   token 数与注入的假用量一致。

轮询使用 5s 有界等待（5ms 间隔），全程无网络；`finally` 中关闭 registry/数据库并删除临时目录。

**TDD 记录**：测试首次运行为 RED（首次断言把中文名排序写死，属测试自身错误），修正后
GREEN；M1 服务链路在 Tasks 1–13 已接通，本测试未再改动服务端生产代码。

## R19 lint 修复

`packages/ui/src/pages/NewProjectPage.tsx` 中的
`// eslint-disable-next-line react-hooks/exhaustive-deps` 引用了仓库未注册的 react-hooks 插件，
导致 `npm run lint` 失败。采用最小修复：删除该废弃指令，替换为说明依赖列表为何是有意为之的
普通注释（`resetToSeed` 每次渲染重建但只调用稳定 setter/ref；`handledJobRef` 保证幂等）。
未新增 eslint 插件依赖；`npm run lint` 退出码 0。

## Electron 手动冒烟

### 原生模块与打包

- `npm run rebuild:native` 成功；以 Electron ABI 直接加载 `better-sqlite3` 通过
  （`ELECTRON_RUN_AS_NODE` 下建表/插入/查询成功）。
- **首次 `npm run dev` 失败（RED）**：`Could not dynamically require
  ".../better_sqlite3.node"`。原因：`better-sqlite3` 是 server 的传递依赖，
  electron-vite 的 `externalizeDepsPlugin` 只识别 desktop 的直接依赖，Rollup 把原生模块
  打进 main bundle 后无法加载 `.node`。
- **修复**：在 `apps/desktop/electron.vite.config.ts` 的 main 配置中为
  `externalizeDepsPlugin` 增加 `include: ['better-sqlite3']`；构建产物 main 现在保留
  `require("better-sqlite3")`，运行时从 `node_modules` 按 Electron ABI 解析。
- 修复后 `npm run dev` 正常启动窗口，库首页经 IPC 加载，原生 SQLite 与迁移可用（GREEN）。
- 冒烟后执行 `npm rebuild better-sqlite3` 恢复系统 Node ABI，并重跑全部门禁（均通过）。
- **未来打包**：打包器必须把 `better-sqlite3` 作为运行时依赖随包分发，并针对目标 Electron
  ABI 重建；它已由 `electron.vite.config.ts` 外部化，不能打进 main bundle。

### 手动清单（本地 OpenAI 兼容 mock）

环境无真实 provider/key，因此使用本地 OpenAI 兼容 mock（`http://127.0.0.1:4599/v1`），
**未使用任何生产服务商或假生产配置**。通过真实设置页保存（key 仅显示掩码），随后：

1. 新建项目 A：种子 → AI 理解 → 选择方向 → 生成蓝图 → 逐条批准 must 锚点 → 批准蓝图 →
   返回库首页（出现“蓝图已批准”横幅）。
2. 新建项目 B：完成 intake 后返回库首页；打开 B 显示“还没有蓝图”（无 A 数据串入）。
3. 重新打开 A：蓝图仍为“蓝图已批准”，锚点锁定提示存在。
4. 实际 `library.db.usage_ledger`：项目 A 2 行、项目 B 1 行，均为 `blueprint`，provider/model
   为 mock，token 非零；mock 日志对应 3 次 chat/completions 请求。

### 冒烟残留

手动冒烟在应用 profile 中留下：

- `%APPDATA%/@novel-studio/desktop/library.db` 与 `ai-secrets.json`（含 mock key 密文），
- `Documents/Novel Studio/冒烟项目A-*`、`冒烟项目B-*`。

清理这些用户目录文件的自动操作被权限分类器拒绝，故保留；需要时可手动删除（或后续在应用内
清理设置/项目）。mock 服务器已停止。

## M1 已知限制

- 不含章节/编辑器/事实账本/审阅/影响分析（M2+）。
- R17：本进程存在存活的蓝图任务时，禁止打开/关闭/删除项目。
- 进程退出后遗留的 queued/running 任务行会保留且不阻塞导航；M2 再恢复/清理。
- AI 设置当前只有单个服务商表单；修改已有服务商必须重新输入 Key。
- `FakeAiProvider` 仅用于测试，不会出现在生产配置中。
- **种子持久化**：intake 开始时写入 `project.seed_text`；新建向导在种子步骤自动保存
  localStorage 草稿，项目创建并开始 intake 后清除。
- **Schema 保护**：库/项目数据库记录的最高 schema 版本高于应用支持版本时，以
  `SCHEMA_TOO_NEW` 拒绝启动/打开。
- 理解阶段的锚点/空白只读（R20）：编辑锚点请在蓝图审阅中操作；理解阶段编辑推迟到 M2。
- 必须先选方向才能生成；跳过/混合方向与生成设置（固定 director / standard / 默认模型）
  推迟到 M2。
- `prompt_version_id` 列为 M2 预留，M1 不写入。
- 依赖锁文件有意使用 `registry.npmmirror.com`，未提交 `.npmrc`。
- `app.setName` / userData 路径清理推迟到 M2；`%APPDATA%/@novel-studio/desktop` 下的既有
  冒烟数据保持不动。
