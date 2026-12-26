# Agent 平台 MVP 实施计划（v2 第一步）

> 2026-12-26 · 按已确认方案实施。范围：**内核 Router + Agent Registry + ToolSpec/Executor + Skills/Methodology 注册表 + Admin 页面（鉴权）+ 前端底部入口**。
> 不做：MCP 接入、RAG/案例库、delegate/handoff、A2A 外部端点（列入下一阶段）。

## 1. 目标 / 验收

| 验收项 | 标准 |
|---|---|
| A1 Router | 内核服务按 `规则 → embedding → LLM 分类 → fallback` 选入口 Agent；决策有记录（method/confidence/reason） |
| A2 Agent Registry | DB 里有 `coding-agent`（engine=coding）与 `data-report-agent`（engine=data-report）两个种子；`agents` 配置含 keywords / description / examples 等卡片信息 |
| A3 ToolSpec + Executor | 工具有 registry（tool_defs，内置工具 seed），Prompt Agent 绑定的工具 id 在运行时按 RunContext 解析（同一份 builtin 实现，多处绑定） |
| A4 Skills / Methodology | 有各自的表 + 管理员可增删改；绑定到 Agent 后进入该 Agent 的上下文 |
| A5 Admin | `/admin` 需 ADMIN_TOKEN 登录（httpOnly cookie）；有 Agents / Tools / Skills / Methodologies 独立页面；可新建/编辑/启用 Agent |
| A6 无发版升级 | 在 admin 新建一个 Agent（不改代码、不重启）→ 下一个请求 Router 能路由到它并产出（用新增「报表设计」类 Agent 验证） |
| A7 不回退 | 已有 eval T1/T7 仍可用；原有 coding / data-report 流程不变 |
| A8 入口 | 主页底部不显眼处有「管理入口」链接 |
| A9 不 push | 只改本地工作区，不 commit/push（除非用户另行说明） |

## 2. 数据模型（SQLite，加到 `schema.ts` + `initDb` 的 CREATE TABLE）

| 表 | 列 |
|---|---|
| `agent_defs` | id, slug(unique), name, description, status('active'/'disabled'), version, config(JSON), created_at, updated_at |
| `agent_defs` 的 config | `{engine?:'coding'\|'data-report', systemPrompt?, model?, tools?, skills?, methodologies?, keywords?, examples?, capabilities?, limits?}` |
| `tool_defs` | id, name, description, capabilities(JSON), requires(JSON), status, created_at, updated_at |
| `skill_defs` | id, name, description, body, version, created_at, updated_at |
| `methodology_defs` | id, name, description, content, version, created_at, updated_at |
| `routing_decisions` | id, session_id, prompt(截断), agent_slug, method, confidence, reason, candidates(JSON), created_at |

> `agent_versions` 快照表放到下一阶段（MVP 用 version 递增；config 整体存储已可回滚手工复制）。

## 3. 内核模块（新增 `src/agent/platform/`）

- `types.ts`：`AgentConfig`、`AgentDef`、`RouteDecision`、`BuiltinToolDef`
- `seed.ts`：`ensurePlatformSeeded()` — 在 initDb 后惰性执行（幂等，module-level promise 防重复）
  - tools：从 `builtin-tools.ts` 的 catalog 写 tool_defs
  - skills：把现有 system-skills markdown 导入 skill_defs（若空）
  - methodologies：seed 2 条示例（「报表设计规范」「通用交付规范」）
  - agents：seed `coding-agent`（engine=coding，keywords=capability.keywords，examples…）、`data-report-agent`（engine=data-report）
- `builtin-tools.ts`：BUILTIN_TOOLS 目录（id/name/description/capabilities/requires）；
  `buildPromptAgentTools(toolIds, ctx)`：按 id 从 `createAllSandboxTools(sandbox)` 里取 → + read_skill / publish_artifact（runtime bound，一份实现多处绑定）
- `router.ts`：`routeRequest({prompt, explicitAgent?, apiKey?, sessionId?})`
  1. explicit slug（body.agent）→ `method:'explicit'`
  2. rules：agent.config.keywords 命中打分；**只有唯一最高分才直接返回**（并列则继续）
  3. embedding：`createEmbeddingProvider`（env）算 prompt 与各 Agent 文本（name+description+capabilities+examples）余弦；top 相似度过阈值 → `method:'embedding'`
     - 任何失败（401/超时）→ 记录 error 字符串，继续下一层（不阻塞）
  4. LLM 分类：`generateText`（deepseek-v4-flash）给全部 Agent 的 slug/name/description/examples，要求只输出 `{ "agent":"slug","confidence":0..1,"reason":"..." }`；解析验证 slug 存在 → `method:'llm'`
  5. fallback：`coding-agent`（默认）→ `method:'fallback'`
  - 每次写 `routing_decisions`（best-effort，不阻塞）
- `prompt-agent.ts`：`buildPromptAgentRuntime(agent, ctx)` → systemPrompt（systemPrompt + 绑定的方法论全文 + 绑定 skills 的清单/使用说明）、tools（tool ids → resolver）、modelId
- `admin-auth.ts`（放 `src/lib/admin-auth.ts`）：ADMIN_TOKEN → sha256 cookie `admin_session`；`isAdminFromCookies()`（server components）/`isAdminRequest(req)`（route handlers）

## 4. route `/api/hello` 改造

1. 去掉 `resolveCapability`；改为 `routeRequest(...)`（在 initDb 之后、buildPrompt 之前）。`body.agent` 可显式指定（调试）。
2. `const engine = route.agent.config.engine; const capability = engine ? getCapability(engine) : undefined;`
3. **有 capability（内置引擎 Agent）** → 走原路径（prompt / orchestrator / roles / gateVerify / verify 全部照旧；capability.id 换成 agent id 用于日志）。
4. **无 capability（Admin 新建的 Prompt Agent）**：
   - systemPrompt = prompt-agent.ts 构建的（persona + 方法论 + skills）
   - tools = 绑定 tool ids 解析出的 (sandbox级) tools
   - 不创建 Orchestrator；直接 runAgent 跑 main loop
   - modelId = config.model || resolveModelId({capabilityId: agent.slug, role: 'main'})
5. `meta` 加 `agent: slug/version`（可观测）；日志打 route 决策。
6. `onTaskDone`：prompt agent 时跳过 `orchestrator.waitAll()`（没有 orchestrator），其余清理照旧。
7. artifact 发布逻辑不变（publishArtifact ctx 复用）。

## 5. Admin API（`src/app/api/admin/...`，全部要 admin 鉴权，除 login）

| Method / Path | 作用 |
|---|---|
| POST `/api/admin/login` {token} | 校验 ADMIN_TOKEN → 设 httpOnly cookie |
| POST `/api/admin/logout` | 清 cookie |
| GET/POST `/api/admin/agents` | 列表 / 新建 |
| GET/PUT/DELETE `/api/admin/agents/[id]` | 详情 / 更新（version+1）/ 删除 |
| GET `/api/admin/tools` | 工具目录（+ POST resync 可重跑 seed） |
| GET/POST `/api/admin/skills`; PUT/DELETE `/api/admin/skills/[id]` | 技能 CRUD |
| GET/POST `/api/admin/methodologies`; PUT/DELETE `/api/admin/methodologies/[id]` | 方法论 CRUD |

- 写 skill 后 `invalidateSkillCache()`，让 `loadSkills()` 能读到 DB 里的 skill。
- 校验：slug 唯一 + `[a-z0-9-]`；slug 不可与保留冲突；必填 name；tools/skills/methodologies 必须是存在的 id。

## 6. Admin 页面（`src/app/admin/...`）

- `/admin/login`：输入 ADMIN_TOKEN → POST login → 跳 `/admin`
- `/admin/layout.tsx`：server component，`cookies()` 鉴权，未登录 redirect 到 `/admin/login`；顶部导航：概览 / Agents / Tools / Skills / 方法论
- `/admin`：概览 + 入口卡片
- `/admin/agents`：列表（name/slug/status/version/keywords/说明）+ 「新建 Agent」
- `/admin/agents/new`：`AgentForm`（client）
- `/admin/agents/[id]`：`AgentForm` 编辑
- `/admin/tools`：tool_defs 表（只读）
- `/admin/skills`、`/admin/methodologies`：列表 + 编辑器（client）
- **AgentForm 字段**：slug/name/description、keywords、examples、systemPrompt、model、
  tools 复选（来自 /api/admin/tools）、skills 复选、methodologies 复选、maxSteps、启用/停用
  → 保存（POST 新建 / PUT 更新）→ 成功跳列表
- 主页底部：`session-sidebar` 最底部加一行很小的「管理入口」链接（/admin）

## 7. 验证

1. `tsc --noEmit` / `npm run build`
2. 重启 dev server；`curl /api/admin/agents` 无 cookie → 401
3. login（ADMIN_TOKEN 写进 .env.local）→ 带 cookie 列表 200
4. 用 admin API 新建 `report-designer` agent（systemPrompt 让它用 publish_artifact 发 markdown/table；
   工具绑定 `web_search`, `publish_artifact`, `read_skill`；绑定 skill/methodology）
   → **不重启** → 发一句此前会去 data-report 的 prompt → routing_decisions 显示 method=llm 选了 report-designer
   → SSE artifact 出来
5. 回归：T1 QA（应该被路由到 coding 或 fallback 正常答）；T7 data-report 还走 data-report 引擎
6. 记录结果写进 docs / 给用户摘要

## 8. 执行顺序

1. schema + db helpers + initDb 表
2. platform 模块（types, builtin-tools, seed, router, prompt-agent）
3. route 集成（engine 分支 + prompt agent 分支）
4. admin-auth + admin APIs
5. admin pages + AgentForm + login
6. footer link + PHASE_LABEL 等小调整
7. build/tsc + 手工端到端验证
8. 总结报告
