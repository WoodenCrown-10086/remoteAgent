# Agent 平台 MVP — 交付说明 & 验证记录

> 2026-12-26 晚 · 未 commit / 未 push（用户要求商讨期不 push；本文件记录工作区状态，待确认后再提交）。

## 1. 做了什么（对照 `agent-platform-mvp-plan.md`）

| 验收 | 状态 | 说明 |
|---|---|---|
| Router：规则 → embedding → LLM 分类 → fallback | ✅ | `src/agent/platform/router.ts`（内核服务）；决策写 `routing_decisions` |
| Agent Registry（DB） | ✅ | `agent_defs`；seed `coding-agent` / `data-report-agent`（engine=原 capability） |
| ToolSpec + Executor 运行时绑定 | ✅ | `tool_defs`（12 个 builtin seed）+ `builtin-tools.ts` builder(ctx)；Prompt Agent 的 tools 按 config 绑定 |
| Skills / Methodology 注册表 | ✅ | `skill_defs`（seed 18 个原 system-skills）、`methodology_defs`（2 条示例） |
| Admin 页面 + 鉴权 | ✅ | /admin/login + 概览 / Agents / Tools / Skills / 方法论；ADMIN_TOKEN → httpOnly cookie |
| 新建 Agent 免发版生效 | ✅ | T8 验证：admin 新建 report-designer → 同一个请求 Router 自动选它 |
| 不回退 | ✅ | T1（LLM 路由→coding）、T7（rule→data-report）回归通过 |
| 底部「管理入口」 | ✅ | `session-sidebar.tsx` 底部新增 10px 灰色链接 → /admin |

## 2. 新增/改动的模块

### 内核（`src/agent/platform/`）

| 文件 | 作用 |
|---|---|
| `types.ts` | AgentConfig / AgentDef / RouteDecision / BuiltinToolDef |
| `repo.ts` | Agent / Tool / Skill / Methodology 的 DB CRUD + routing_decisions |
| `router.ts` | 内核 Router：explicit → rule → embedding → LLM 分类 → fallback；写决策 |
| `builtin-tools.ts` | 12 个 builtin ToolSpec 目录 + `buildPromptAgentTools(toolIds, ctx)`（同一实现按 RunContext 实例化） |
| `prompt-agent.ts` | Prompt Agent 的 runtime：systemPrompt + 方法论（常驻）+ skills 清单 + tools + model |
| `seed.ts` | 幂等活动种子（tools/skills/methodologies/2 个 engine Agent） |
| `admin-validation.ts` | agent 表单校验 helpers |

### DB（schema.ts / db.ts initDb）

新表：`agent_defs`、`tool_defs`、`skill_defs`、`methodology_defs`、`routing_decisions`。
initDb 末尾动态 import `ensurePlatformSeeded()`（幂等；重启不重复）。
`skills.ts` 的 `loadSkills()` 现在优先读 `skill_defs`（admin 改 skill → invalidateSkillCache → 生效）。

### 路由改造（`src/app/api/hello/route.ts`）

- 去掉 `resolveCapability`；改为 `await routeRequest({prompt, explicitAgent: body.agent, apiKey, sessionId})`
- `routeDecision.agent.config.engine` 存在 → `getCapability(engine)` 走原 engine 流程（coding/data-report 完全照旧）
- 不存在（admin 新建的 Prompt Agent）→ `buildPromptAgentRuntime` → systemPrompt + tools（registry 绑定）；
  不创建 Orchestrator，直接 runAgent main loop
- `meta` 带 `agent` / `agentVersion` / `capability`；`modelId` 来自 runtime

### Admin

- `src/lib/admin-auth.ts`：ADMIN_TOKEN → sha256 cookie `admin_session`；`isAdminRequest` / `isAdminFromCookies` / `requireAdminPage`
- API：
  - `POST /api/admin/login|logout`
  - `GET/POST /api/admin/agents`；`GET/PUT/DELETE /api/admin/agents/[id]`
  - `GET/POST /api/admin/tools`（POST=resync builtin）
  - `GET/POST /api/admin/skills`；`PUT/DELETE /api/admin/skills/[id]`
  - `GET/POST /api/admin/methodologies`；`PUT/DELETE /api/admin/methodologies/[id]`
- 页面：`/admin/login`、`/admin`（概览 + 最近路由决策）、`/admin/agents`、`/admin/agents/new`、
  `/admin/agents/[id]`（AgentForm：slug/name/description/keywords/examples/systemPrompt/model/
  tools 复选/skills 复选/methodologies 复选/maxSteps/status）、`/admin/tools`、`/admin/skills`、`/admin/methodologies`

### 前端

- `session-sidebar.tsx` 底部加的「管理入口」链接（低调 10px 灰字）
- （既有 `artifact-view.tsx` 继续负责表格/kv/markdown 渲染）

## 3. 怎么用 Admin

1. `.env.local`（或服务器 `.env.production`）加：
   ```
   ADMIN_TOKEN=你的口令
   ```
   重启服务（`npm run start`）。
2. 打开 http://localhost:3000/admin （或主页左侧栏底部「管理入口」），输入 ADMIN_TOKEN 登录。
   - 未登录 /api/admin/* → 401；/admin → 307 → /admin/login。
3. `/admin/agents` → 新建 Agent：
   - 填写 slug / name / description（Router 看这个）/ keywords / examples / systemPrompt
   - 勾选 Tools（12 个 builtin 任选）、Skills、方法论
   - 保存 → 新 Agent 立即执行 `status=active`，**下一个请求** Router 就会看到它（无需发版/重启）
4. `/admin/tools` 看 ToolSpec 目录；`/admin/skills` 新建 skill（立刻进 `loadSkills()`）；
   `/admin/methodologies` 新建方法论（绑定到的 Prompt Agent 会常驻注入 prompt）。

> 本次本地测试口令放在 `.env.local`：`ADMIN_TOKEN=agent-admin-2026-mvp`（.env.local 被 gitignore，不会进仓库）。
> 请改成你自己的口令。

## 4. 实测验证（2026-12-26 晚，本地 3000）

### 4.1 基础鉴权/seed

- `GET /api/admin/agents` 无 cookie → **401**
- 登录（`POST /api/admin/login {token}`）→ 200 + Set-Cookie
- `GET /admin` 无 cookie → **307 → /admin/login**；带 cookie → 200
- `/admin/agents/new`、`/admin/tools`、`/admin/skills`、`/admin/methodologies` → 200
- 错误 token → 401
- seed counts：**agents=2（初始）→ 3（新建后）、tools=12、skills=18、methodologies=2**
- **重启后** agents 仍 3 个（coding-agent, data-report-agent, report-designer）→ 持久化 + seed 幂等

### 4.2 Router（routing_decisions 实际数据）

| prompt 摘要 | method | → agent | conf | 说明 |
|---|---|---|---|---|
| 「用两三句话解释 Node.js event loop」 | **llm** | coding-agent | 0.60 | 无关键词命中 → LLM 分类 |
| 「请帮我收集并整理一份表格：2024 中国三大运营商…」 | **rule** | data-report-agent | 0.5 | keywords hit (2) |
| 「把 2024 三大运营商关键经营数字，做成设计很漂亮的一页式报告…」 | **llm** | **report-designer** | **0.82** | 新 Agent 被选中（无关键词命中，靠 description/examples） |

（embedding 层：本环境 `EMBEDDING_API_KEY` 401 / GEMINI fetch failed → 自动记录 embeddingError 并落到 LLM 分类；
代码路径已具备，配好 embedding provider 后会先走。见 `router.ts` `embeddingClassify`。）

### 4.3 关键演示 T8：管理员新建 Agent → 不重启 → 下一次请求自动路由

- `node eval/mvp-admin-demo.mjs`：admin 新建 skill `beautiful-report` + agent `report-designer v1`
  （systemPrompt = 报表设计师；tools = publish_artifact, read_skill, web_search；skills = beautiful-report；
  methodologies = 数据报表设计规范）
- 随后直接发 T8 prompt（无任何关键字命中）：
  - 耗时 **60.5s**，5 steps，11 tools（read_skill 1 / web_search 5 / publish_artifact 5），errors=0
  - 路由：**method=llm, confidence=0.82 → report-designer v1**（不是 coding / data-report）
  - 产出 **5 个 artifact**：kv（KPI 卡片）、table×2（经营/用户业务对比）、markdown（洞察）、links（来源）
  - `eval/runs/T8-report-designer-llm-route.{summary.json,events.jsonl}` 可查；session `7ff922d7-…`

### 4.4 回归

- T1（QA fast）：6.25s，0 agents，1 step，3/3 checks PASS；route llm → coding-agent，正常直接回答
- T7（data-report fast）：300.5s，1 agent（data-analyst），55 steps，checks PASS；route rule → data-report-agent，`verifying` passed

## 5. 已知限制（MVP 范围外，下一阶段）

- **embedding 在本环境不可用**（401 / fetch failed）→ 只有规则 + LLM 分类真正跑到；代码路径在。
- **MCP 接入未做**：tools 仅 builtin seed；`/admin/tools` 只读（POST 可 resync builtin）。
- **Agent → Agent 通信（delegate/handoff）未做**；`agent_versions` 快照/回滚未做（只有 version 递增）。
- **RAG / 案例库未做**。
- Tool 的 `requires`（sandbox 等）目前只存在 catalog/展示里，**运行时没有强制校验**（Prompt Agent 绑定
  read_file 等没有 sandbox 时会得到 tool 但调用会失败——MVP 未拦）。
- Prompt Agent 的 `limits.maxSteps` 已接到 `runAgent` 的 maxSteps（不设用默认 100）。
- Router 决策的 `embeddingError` 只在日志里，没入库。
- 没有 admin 操作审计表（只 console.log）。
- 未提交 git（按此前要求，商讨阶段不 push；commit 也没做）。
