# 能力（Capability）架构 & 多 Agent 调度

> 2026-12-26 重构：从「只有 coding 一种硬编码多 Agent 流程」→ 「能力注册表 + 能力自定义角色 +
> 模型路由 + 结构化交付物（前端渲染）」。

## 1. 一眼看懂

```
                          ┌──────────────────────────────────────────────┐
 用户 prompt ──► resolveCapability() ──► CapabilityDef（能力注册表）    │
                  （关键词打分，默认 coding；body.capability 可显式指定） │
                          └──────────────────────────────────────────────┘
                                │
          ┌─────────────────────┼──────────────────────┐
       coding               data-report            未来: pdf / form / ...
          │                     │
   roles: planner/coder/  roles: data-analyst/       roles: ...
   reviewer/evaluator     data-reviewer
          │                     │
          └──────────┬──────────┘
                     ▼
              Orchestrator（通用调度器：不再写死角色）
       register → dispatchBatch → wait → gateVerify → verify → phase/agent 事件
                     │
         ┌───────────┴────────────┐
   AgentRole 定义（能力提供）    模型路由 resolveModelId(能力, 角色)
                     │
                     ▼
       子 Agent 工具： 沙箱工具 + read_skill + report_skill_gap
                     + capability.extraRoleTools(role, ctx)
                     └─ data-analyst 额外有 publish_artifact
                                │
                                ▼
       publish_artifact → artifacts 表 → SSE `artifact` 事件 → 前端 ArtifactView
       （table / form / markdown / links / kv）
```

## 2. 核心概念

### 2.1 CapabilityDef（`src/agent/capabilities/types.ts`）

| 字段 | 说明 |
|---|---|
| `id` / `name` / `description` | 能力标识与描述 |
| `keywords` | 路由关键词（用户 prompt 命中越多，分数越高） |
| `roles` | **这个能力的角色表**（`Record<string, AgentRole>`）——dispatch 的 role 枚举来源 |
| `supportsPlan` | 是否注入 3-planner 共识的 `plan` 工具（仅 full 模式） |
| `buildPrompt({prompt, requestedSkills, mode})` | 主 Agent 的 system prompt（fast/full 可不同） |
| `extraRoleTools(role, ctx)` | 能力专属工具（如 data-analyst 的 `publish_artifact`） |
| `gateVerify(report, ctx)` | 产物门禁（coding: coder 必须 report_artifact 且文件真实存在） |
| `verify(ctx, {artifacts, tasks})` | 「验证阶段」：角色 `verifyAfter=true` 时在门禁后自动跑（coding: 分层 test-gate；data: 是否发布了 table/form） |
| `verifyPhase` | 验证阶段发的 phase 名（coding 默认 `testing`；data 用 `verifying`） |

### 2.2 AgentRole（`src/agent/roles.ts`）

`AgentRoleName` 从 union **泛化为 string**；新增可选字段：

| 字段 | 说明 |
|---|---|
| `phase` | 该角色对应的阶段 key（前端 PHASE_LABEL；如 coding→coding，data-analyst→analyzing） |
| `verifyAfter` | 该角色完成/门禁通过后，是否触发能力定义的 `verify` 阶段 |
| `declaresArtifacts` | 是否注入 `report_artifact`（声明文件产物，供门禁检查存在） |
| `model` | 可选：角色级模型覆盖（代码显式指定） |

### 2.3 Orchestrator 不再写死角色

`OrchestratorOpts` 新增：

```ts
roles?: Record<string, AgentRole>;   // 不传则默认 ROLE_POOL（coding），向后兼容
extraRoleTools?: (role: AgentRole) => Record<string, any>;
capabilityId?: string;
verifyPhase?: string;
```

内部所有 `ROLE_POOL[...]` 改为 `this.roles[...]`；
`dispatchBatch` 的验证阶段从「role === 'coder'」改为「`roles[role].verifyAfter`」；
`report_artifact` 注入从「role === 'coder'」改为「`role.declaresArtifacts`」。

### 2.4 能力路由 `resolveCapability()`

`src/agent/capabilities/index.ts`：

- 显式：`POST /api/hello { "capability": "data-report" }` → 直接用（调试/未来 UI）。
- 自动：对注册表的 `keywords` 打分；**coding 的得分作为基线**，其它能力必须严格更高才胜出
  → 默认 coding（向后兼容），数据类关键词命中时才走 data-report。
- 例：「请帮我收集并整理一份表格：…」→ data-report；「写一个 React 待办页面」→ coding。
- 注意：纯关键词打分，属于启发式；后续可换 LLM 分类器（接口不变）。

### 2.5 模型路由 `resolveModelId()`（`src/agent/model-router.ts`）

按「能力 + 角色」解析模型 id（**前端/用户完全不感知**）：

优先级：`role.model`（代码显式） > `AGENT_MODEL_<CAPABILITY>_<ROLE>` > `AGENT_MODEL_<ROLE>`
> `AGENT_MODEL_<CAPABILITY>` > `AGENT_MODEL` > `deepseek-v4-flash`。

例：`AGENT_MODEL_DATA_ANALYST=deepseek-v4-flash`、`AGENT_MODEL_CODING_CODER=...`。
主 Agent 用 `role: 'main'`。`runAgent` / `runAgentLoop` 新增 `modelId?: string` 参数。

### 2.6 结构化交付物（artifacts）

- DB：新表 `artifacts`（id, session_id, kind, title, description, payload JSON, agent_id, task_id, created_at）
  在 `initDb` 里 `CREATE TABLE IF NOT EXISTS`（旧库自动补）。
- 工具：`src/agent/tools/publish-artifact.ts` → `publish_artifact({kind,title,description,payload})`
  支持 kind：`table` / `form` / `markdown` / `links` / `kv`。
- 发布流程（route.ts 的 `publishArtifact`）：
  `insertArtifact(...)` → `publishedThisRun.push(...)` → `onOrchestratorEvent({type:'artifact', artifact})`
  → SSE 广播（前端即时显示）→ 也写 DB（刷新后 `/api/sessions/:id/artifacts` 拉回）。
- API：`GET /api/sessions/:id/artifacts`。
- 前端：`src/components/artifact-view.tsx` — `ArtifactView` 按 kind 渲染：
  table（表格 + CSV 下载 + caption）/ form（可填写，提交后把 JSON 作为新消息发给 Agent）/
  markdown / links / kv。`agent-app.tsx` 在聊天区下方展示「📦 交付物」面板；SSE `artifact` 事件 → 追加。
- 和 `report_artifact` 的区别：`report_artifact(paths)` 是**沙箱文件**声明（门禁校验存在）；
  `publish_artifact` 是**前端可渲染的结构化数据**。

## 3. 现有能力

### coding（`src/agent/capabilities/coding.ts`）

原流程原样搬进能力：
- roles = `ROLE_POOL`：planner / coder / reviewer / evaluator（各带 phase/verifyAfter/declaresArtifacts）
- `buildPrompt` = 原来的 `buildSystemPrompt`（fast / full）
- `gateVerify` = coder 必须 report_artifact 且文件真实存在
- `verify` = `runTestGate`（分层验证：tsc → 单测 → health → 按需 e2e）
- `supportsPlan: true`

### data-report（`src/agent/capabilities/data-report.ts`）— 新能力示例

- roles：`data-analyst`（联网收集 → 发布 table/form，verifyAfter）、`data-reviewer`（审核）
- fast prompt：直接 dispatch data-analyst → 自动 verify → 总结
- full prompt：data-analyst → data-reviewer → 有问题打回 data-analyst
- `extraRoleTools`：data-analyst 有 `publish_artifact`
- `verify`：本次任务必须发布过 `table` 或 `form` 交付物，否则 gateFailures → 主 Agent 打回
- `verifyPhase: 'verifying'`（前端 PHASE_LABEL: 数据验证）
- 前端角色图标/标签：`data-analyst` → 数据整理（Database icon），`data-reviewer` → 数据审核

**实测**（2026-12-26，fast 模式，`eval/tasks.json` 的 T7）：
「请帮我收集并整理一份表格：2024 年中国三大运营商…」→
SSE 里出现 `artifact`（table 8 列 × 3 行 + links 来源 8 条），
`/api/sessions/:id/artifacts` 可查；`verifying` 阶段 passed。

## 4. 新增一个能力（checklist）

1. 新建 `src/agent/capabilities/<id>.ts`，导出 `CapabilityDef`：
   - 定义自己的 `roles`（`AgentRole`：systemPrompt/tools/maxSteps/phase/verifyAfter…）
   - `buildPrompt`（主 Agent 怎么调度，fast/full）
   - 需要前端展示就 `extraRoleTools` 里加 `publish_artifact`
   - 需要校验就写 `gateVerify` / `verify`
2. 在 `src/agent/capabilities/index.ts` 的 `REGISTRY` 里 push 进去（可加关键词）。
3. 前端若需要新 phase/role 文案：在 `agent-status-bar.tsx` 的 `PHASE_LABEL` / `ROLE_LABEL` 加映射（可选）。
4. 新 kind 的交付物：在 `artifact-view.tsx` 的 `ArtifactBody` / `KIND_META` 加渲染分支（可选）。

**orchestrator / route / runner 都不用改**。

## 5. 本次改动文件

- 新增：`src/agent/capabilities/{types,coding,data-report,index}.ts`、
  `src/agent/model-router.ts`、`src/agent/tools/publish-artifact.ts`、
  `src/components/artifact-view.tsx`、`src/app/api/sessions/[id]/artifacts/route.ts`
- 改：`src/agent/roles.ts`（AgentRole 扩展）、`src/agent/orchestrator.ts`（roles/能力注入、
  verifyAfter、modelId）、`src/agent/tools/dispatch.ts`（role 枚举动态）、
  `src/agent/agent-loop.ts` / `runner.ts`（modelId）、`src/db/schema.ts` / `db.ts`（artifacts 表）、
  `src/app/api/hello/route.ts`（能力路由 + 能力上下文 + artifact 发布）、
  `src/components/agent-app.tsx`（artifacts state/SSE/拉取/面板）、
  `src/components/agent-status-bar.tsx`（data 角色/阶段标签）
- 修复：`src/agent/tools/web-search.ts`、`web-fetch.ts`（`node -e ${JSON.stringify(script)}` 在 shell 双引号里
  `\n` 不是换行 → SyntaxError；改用 `run-node-script.ts` 写临时 .js 文件执行）；
  web_search 搜索源改为 Bing HTML 优先 + DDG html 兜底（DDG lite 返回 202 反爬）。

## 6. 已知限制 / 下一步

- **搜索质量**：Bing HTML 对英文查询正常，中文 query 实测会退化成泛结果（"中国移动 …" → 中国百科）；
  百度 HTML 有相关结果但结构复杂未接。建议：配 `SEARCH_API_KEY`（Tavily/Serper/Brave）或接百度解析。
- **路由是关键词**：可换 LLM 分类器（`resolveCapability` 接口不变）。
- **模型路由**：目前只接了 DeepSeek provider（`createDeepseek`）；换 provider 需要扩展 `createModel`
  工厂（`resolveModelId` 已经返回 model id）。
- **data capability 一轮较贵**：T7 首跑 84 steps / 476s（web_search 故障时用 76 次 execute_command 抓网页）；
  修 web_search 后应会下降（见 `eval/results.json`）。
- **artifacts 上下文**：目前 `artifact` 事件只进前端展示，不注入主 Agent 上下文（可以后续补）。
- **表单提交**：form 的「提交」→ 把 JSON 作为新消息发给 Agent（app 内可达）；尚未做独立的表单持久化。
