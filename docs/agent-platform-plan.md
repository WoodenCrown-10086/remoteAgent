# Agent 平台化重构规划（v2）

> 2026-12-26 · **规划稿，未改代码**。上一轮 capability 层（commit `553eb06`）作为过渡资产，先不删。
> 目标：**调度系统是项目骨架；Agent 是注册在后台 Agent 池里的可插拔一等公民；工具/技能/方法论/案例/RAG 是独立资源，注册时绑定；管理员后台动态添加，无需发版。**

---

## 0. 一句话

把 code-agent 从「一个写死的 Coding 多 Agent 流程」重构成
**「Agent Kernel（调度内核） + Agent Registry（真实 Agent 池） + Resource Registry（工具/技能/方法论/案例/知识库） + Admin 控制台」**。

用户看到的是同一个聊天框；后台注册一个新 Agent 后，同样的问题被路由到更强的新 Agent —— **用户无感升级**。
CodingAgent 只是注册表里的一个 Agent（不过是内置的种子 Agent 之一）。

---

## 1. 我对需求的理解（验收标准）

| # | 要求 | 说明 |
|---|---|---|
| R1 | **内核 = 骨架** | 会话、事件流(SSE)、路由、运行、registry、artifact、trace、鉴权都在内核；内核里**没有 coding 的任何 prompt/角色/工具** |
| R2 | **Agent 一等公民** | Agent 有 id、name、description、version、status、绑定资源；可注册/启停/版本化；CodingAgent 是其中之一 |
| R3 | **资源分离** | Tools、Skills、Methodology（方法论）、Case Library（案例库）、Knowledge/RAG、Model provider 都是独立实体，Agent 注册时才指定要哪些 |
| R4 | **不重新发版就能升级** | 后台注册/启用 Agent/工具/技能 → 下一个请求 router 就能选到它；DB 驱动 + 注册表热更新 |
| R5 | **Admin 独立页面** | 只给管理员用（不对普通用户开放），可以新建/编辑/发布 Agent，试跑，看版本 |
| R6 | **Agent 间通信** | 支持 delegate（委派子任务拿回结果）与 handoff（转交控制权）；有 task/message/artifact 约定 |
| R7 | **用户无感** | 模型选择、Agent 切换、版本切换都对用户透明（前端只有「阶段 / 产物」） |
| R8 | **可评测可回滚** | 每次 run 有 trace；版本可切换/回滚；同一题可对比新旧 Agent |

与 v1 的**本质区别**：
- v1 的 `capabilities.roles` 是「一次任务内部的角色池」（planner/coder/...）——同一进程里写死的 prompt 片段；
- v2 的「Agent 池」是**后端可注册的、有版本、有卡片、可被路由的真实执行单元**；
- 「角色」降级为某个 Agent（如 CodingAgent）**内部团队**的实现细节，不再是全局可派发对象。

---

## 2. 业界成熟方案 & 借鉴点

| 方案 | 核心做法 | 我们借鉴什么 |
|---|---|---|
| **MCP（Model Context Protocol）**（[架构](https://modelcontextprotocol.io/docs/learn/architecture)） | Agent ↔ Tool 的标准化：Server 暴露 tools/resources/prompts，客户端 `tools/list` **动态发现** | **工具独立注册、动态加载**：tool_defs 存 schema，runtime 解析成 AI SDK tool；以后接 MCP server 就是「注册一个 provider」 |
| **A2A（Agent2Agent）协议**（[规范](https://a2a-protocol.org/latest/specification/)） | Agent ↔ Agent 水平通信：**AgentCard**（`/.well-known/agent-card.json`）描述 name/description/skills/examples/input-output modes；Task 生命周期（submitted/working/completed…）、Message/Part/Artifact、流式状态更新 | **AgentCard 就是路由依据**（description、skills、examples）；Task/Message/Artifact 的通信信封；未来可暴露 A2A 兼容端点 |
| **OpenAI Agents SDK — orchestration**（[文档](https://developers.openai.com/api/docs/guides/agents/orchestration)） | 两种编排：**agents as tools**（manager 留控制权，把专家当工具调用）和 **handoffs**（把控制权转交）| `delegate_agent`（同步委派，收回结果）与 `handoff_agent`（转交）两种内核能力 |
| **LangGraph supervisor**（[langgraph-supervisor](https://pypi.org/project/langgraph-supervisor/)） | 中心 supervisor 按上下文把任务分给 worker；可多层团队 | 分层编排：Router（选入口 Agent）→ 入口 Agent 团队内的 supervisor |
| **Anthropic Agent Skills**（[文档](https://claude.com/resources/articles/building-agents-with-skills-equipping-agents-for-specialized-work)） | `SKILL.md`（YAML frontmatter name/description + markdown）；**progressive disclosure**：只把 name/description 给模型，按需 `read_skill` 加载正文 | 我们已有 system-skills（markdown），升级为 DB 中可注册、可版本化、按 Agent 绑定；沿用按需加载 |
| **Dify 插件生态**（[Dify v1.0](https://dify.ai/de/blog/dify-v1-0-building-a-vibrant-plugin-ecosystem)） | 插件与核心解耦：models/tools 是 plugin，可单独更新而不必升级平台；有管理后台 | **控制台 + 注册表 + 发布流**：管理员在 UI 里组合 Agent，不用发版 |

结论：我们不自造协议标准，但采用同一套抽象（**AgentCard / Task / Artifact / delegate / handoff / skill 渐进披露**），内核先做成进程内实现，**信封结构设计成与 A2A 兼容**，将来接外部 Agent 只需加一个 transport 层。

---

## 3. 目标架构

### 3.1 分层

```
┌─────────────────────── 控制面 (Admin, 仅管理员) ───────────────────────┐
│  /admin  →  Agent Editor / 试跑 / 发布版本 / 资源管理 / Runs / 审计    │
│  Admin API (/api/admin/*, ADMIN_TOKEN → httpOnly cookie)              │
└───────────────────────────────┬───────────────────────────────────────┘
                                │ 写 registry（DB）→ revision++ → 热生效
┌───────────────────────────────▼───────────────────────────────────────┐
│                         Agent Kernel（骨架，不含业务）                   │
│                                                                       │
│  TaskGateway ──► Router (route: 选入口 Agent)                          │
│                    │                                                  │
│                    ▼                                                  │
│  AgentRuntime ──► ResourceResolver ──► model / prompt / tools /        │
│    │                 skills / methodology / knowledge / cases         │
│    │                                                                  │
│    ├─► AgentRegistry (AgentCard / version / status / routing config)   │
│    ├─► ToolRegistry · SkillRegistry · Methodology · Knowledge · Cases │
│    ├─► AgentComm: delegate_agent / handoff_agent（task 树、消息信封）   │
│    ├─► EventBus → SSE（agent_start / phase / text / artifact …）        │
│    ├─► ArtifactService（已有 artifacts 表） + RendererRegistry（前端）   │
│    └─► Trace/Usage（runs / run_events）                                │
└───────────────────────────────┬───────────────────────────────────────┘
                                │ 资源实现
┌───────────────────────────────▼───────────────────────────────────────┐
│ 资源层：builtin tools（沙箱/web/…）· MCP servers · HTTP tools          │
│         skills(DB) · methodology docs · knowledge bases · cases       │
│         model providers（DeepSeek 等）                                 │
└───────────────────────────────────────────────────────────────────────┘
  内置 Agent（种子）：CodingAgent（团队：planner/coder/reviewer/evaluator）
                     DataReportAgent（data-analyst / data-reviewer）
                     未来：报表美化 Agent、PDF Agent、表单 Agent …
```

### 3.2 核心对象

```ts
// 可被 Router 看到的「名片」——对齐 A2A AgentCard 的核心字段
interface AgentCard {
  id: string; slug: string; name: string; description: string;
  version: number; status: 'draft' | 'active' | 'deprecated';
  capabilities: string[];                  // ['coding','web-app'] / ['data-table']
  skills: Array<{ id; name; description; tags?; examples?: string[] }>;
  defaultInputModes: ['text/plain'];
  defaultOutputModes: string[];            // ['artifact:table','artifact:chart','text/markdown']
  examples: string[];                      // 路由样例（embedding 分类的 prototypes）
  routing: { keywords?: string[]; priority?: number; weight?: number };
}

// Agent 版本的运行配置（config_json，注册时指定要哪些资源）
interface AgentVersionConfig {
  kind: 'prompt' | 'team';                 // 简单 PromptAgent 或 TeamAgent
  model: { provider: 'deepseek'; model: string; params?: Record<string, unknown> };
  systemPrompt: string;                    // Persona / role
  tools: string[];                         // tool_defs.id 列表（显式绑定）
  skills: string[];                        // skill id 列表（按需 read_skill）
  methodologies: string[];                 // 方法论 id 列表（常驻 prompt 的 SOP/rubric）
  knowledge: string[];                     // KB id 列表（→ 自动挂 knowledge_search 工具）
  cases: string[];                         // 案例库 id（few-shot 检索）
  limits: { maxSteps: number; maxRounds: number; timeoutMs?: number };
  delegation?: { allowedTargets: string[]; mode: 'delegate' | 'handoff' };
  team?: { roles: Array<{ role; agentRef?; ... }> };   // TeamAgent 的内部角色实现
}
```

**Agent 版本化**：`agents`（id/slug/name/description/status/current_version_id）
+ `agent_versions`（version、card_json、config_json、published_at、changelog）。
发布 = 新增不可变版本并把 `current_version_id` 指过去；回滚 = 把指针指回旧版本。

### 3.3 数据模型（新增表，草案）

| 表 | 作用 |
|---|---|
| `agents` / `agent_versions` | Agent 身份 + 不可变版本快照（card/config） |
| `tool_defs` | 工具定义：name、description、input_schema(JSON)、executor(json)、version、status |
| `tool_providers` | builtin / mcp / http 连接配置（MCP server url…） |
| `skill_defs` | SKILL.md 的 name/description/content(JSON)、version、status |
| `methodology_defs` | 方法论（SOP/checklist/质量 rubric），content、version |
| `knowledge_bases` / `knowledge_docs` / `knowledge_chunks` | RAG 知识库（可复用现有 embedding/vector 设施） |
| `case_defs` | 案例：input、output、tags、quality（few-shot 检索 + 评测） |
| `model_providers` | 模型/凭据（或只存引用） |
| `runs` / `run_events` | 一次执行的 trace：agent_id+version、parent_run_id、状态、tokens、耗时；事件流 |
| `agent_messages` | Agent 间通信信封（task/message/artifact ref），也可作 A2A 兼容的存储 |
| `routing_decisions` | 每次路由的候选、分数、选中原因（可解释、可评估） |

已有表继续用：`sessions`、`messages`、`agent_tasks`、`artifacts`。

### 3.4 请求流程

```
POST /api/hello {prompt, mode}
  → TaskGateway（会话/沙箱/持久化，同现在）
  → Router.route(prompt, {explicitAgent?, session})
       0) 显式指定 agentSlug → 直接用（管理后台/调试/未来 UI）
       1) 规则：capability 关键词命中
       2) 语义：对 AgentCard 的（description + examples + skills）做 embedding → topK
       3) 仍不确定 → LLM 分类（结构化输出：agentId/confidence/reason，用小模型）
       4) fallbackAgent（默认 general/coding）
       → { agentId, version, confidence, method, reason } 写 routing_decisions
  → AgentRuntime.run(AgentVersion, task)
       ResourceResolver: 拉 model / 拼 system prompt（persona + methodology + skill 目录）
                         / 解析 tool_defs → AI SDK tools / 挂 knowledge_search
       → 现有 agent loop（streamText / tool 执行 / SSE 事件）
       → 产出 artifacts（已有 publish_artifact → artifacts 表 → SSE → ArtifactView）
  → summary → QQ 通知（现有逻辑）
```

### 3.5 Router 与「原来角色池」不是一层（关键）

| 层 | 谁来 | 作用 | 例子 |
|---|---|---|---|
| **Router（内核服务）** | 不是 LLM Agent（可含分类模型） | 根据 Agent 池的 AgentCard，选**入口 Agent** | 「帮我做数据报表」→ `beautiful-report-agent v2` |
| **Supervisor / Team**（可选） | 某个 TeamAgent 内部 | 把一次任务拆给团队内的角色/子 Agent | CodingAgent 内部：planner→coder→reviewer→evaluator |
| **Role / Sub-agent**（v1 的层） | Agent 内部实现细节 | 单个步骤的执行者 | coder-1、data-analyst-1 |

> 「主 Agent 来做调度」两种做法我们都考虑：
> - **推荐**：Router 是内核的确定性服务（规则 + embedding/LLM 分类），可解释、好评测、可回滚；
> - 也可以把一个 **Supervisor Agent** 注册进池，做的事就是「用 delegate 调其他 Agent」——它只是普通 Agent 的一种用法（agents-as-tools）。
> 两者不冲突：内核 Router 决定「入口」，入口 Agent 内部可以继续用 delegate 做多步调度。

**用户无感升级示例**：
1. 现在用户问「做一份运营商数据对比报表」→ Router 命中 `data-report` 的 keywords → 旧的 `data-analyst` 输出普通 table。
2. 管理员在 `/admin` 新建 `report-designer-agent`：description/skills 写「数据可视化报表、KPI 卡片、图表」+ examples 包含同类问法；
   绑定 `chart_render` 工具、`report-methodology v1`、`数据报表 skill`、`品牌视觉规范 methodology`、`行业案例库`；发布。
3. 同一句用户 prompt 再问 → Router 的 embedding/LLM 分类把 `report-designer-agent` 排到前面 → 新 Agent 输出 KPI 卡片+图表 artifact。
4. 新 Agent 不好用？把它的 weight 调 0 / 下线 / 回滚旧版本，用户完全不知道这些发生。

### 3.6 Agent 间通信

- **两种语义**（对齐 OpenAI Agents SDK）：
  - `delegate_agent(agentId, task)`：**agents-as-tools** — 父 Agent 保持控制权，等结果回来，再继续；同步、可并行。用于分工。
  - `handoff_agent(agentId, reason)`：**handoff** — 控制权转交，子 Agent 的回答成为最终回复（triage 式）。用于「这不是我擅长的，交给专家」。
- **信封**（与 A2A 的 Task / Message / Part / Artifact 对齐）：
  ```ts
  interface AgentTaskEnvelope {
    taskId: string; contextId: string;        // 对话上下文
    from: { runId; agentId }; to: { agentId; version };
    message: string;                          // 自包含的任务描述（不泄漏整段历史）
    inputs?: unknown[]; artifactRefs?: string[];  // 引用已有 artifacts 而不是复制大文本
    depth: number;                            // 防递归
  }
  interface AgentResult {
    status: 'completed'|'failed'|'canceled';
    summary: string; artifactRefs: string[]; data?: unknown;
    usage?: { tokens; ms }; traceRunId: string;
  }
  ```
- **传递方式**：内核内存 EventBus（现在）→ `agent_messages` / `runs` 落库 → 以后可换队列（长任务）；
  对外远期可暴露 A2A 兼容端点（AgentCard `/.well-known/agent-card.json`、tasks/send、tasks/get、SSE）。
- **治理**：`delegation.allowedTargets` 白名单；maxDepth 默认 2~3；同一 run 内防环；超时/预算；子 Agent 只拿 task+artifact 引用（上下文隔离，和现在 dispatch 的 self-contained task 一致）。
- **可观测**：`runs.parent_run_id` 形成任务树；前端可以在「阶段 / Agents」里展示 agent 切换（现有事件通道加 `handoff` / `agent_switch`）。

### 3.7 资源分离（Agent 注册时绑定）

| 资源 | 存储 / 形态 | 绑定后运行时效果 | 怎么动态加 |
|---|---|---|---|
| **Tools** | `tool_defs`（name, description, JSON Schema, executor 引用） | 只把这些解析成 AI SDK tools 注入该 Agent | 管理员注册；executor 可以是 builtin 名、MCP server 的 `tools/list`、HTTP/OpenAPI；**MCP 接入是重点** |
| **Skills** | `skill_defs`（SKILL.md：frontmatter name/description + 正文） | 把目录（name+description）放进 prompt；模型用 `read_skill` 按需加载全文（progressive disclosure） | 后台上传/粘贴 markdown → 新版本 |
| **Methodology（方法论）** | `methodology_defs`（SOP / checklist / quality rubric / 输出格式规范） | **常驻注入** system prompt（非按需）——解决「怎么做才对」 | 后台写文档 → 绑到 Agent 版本 |
| **Case Library（案例库）** | `case_defs`（input → 期望 output、tags、quality） | 检索相似案例作为 few-shot / 参考；也做回归评测 | 后台录入/导入 |
| **Knowledge / RAG** | knowledge_bases + docs + chunks + embeddings | 自动挂 `knowledge_search(kbIds)` 工具；回答要引用来源 | 后台上传文档 → 异步 ingest（chunk+embed） |
| **Models** | model_providers（provider + model + 参数） | Agent 版本里 `model` 字段决定，按「能力+角色」也可覆盖（沿用 resolveModelId 的思路） | 后台改绑定；「用户无感知」 |

**边界说明**：
- Skill ≠ Methodology：Skill 是「可调用的操作手册」，按需读；Methodology 是「这个 Agent 永远遵守的做事原则/质量标准」，每轮都在。
- Method ≠ Case：方法论是规则，案例是样例。
- RAG 是**知识库资源**，跟 skill/案例分离；Agent 绑哪个 KB 就能查哪个，不绑就没有这个工具。

### 3.8 Admin 控制台

- 路由：`/admin`（独立 layout，**不在主界面导航里**）。
- 鉴权：`ADMIN_TOKEN`（env）→ 登录后 httpOnly signed cookie；可加 IP allowlist（只本机/内网）；
  `/api/admin/*` 全部走同一鉴权 middleware；写操作 audit log。
- 页面（建议）：
  - `/admin/agents`：列表（name / description / status / version / 绑定资源数 / routing weight / 最近 runs）
  - `/admin/agents/[id]`：编辑（name、description、capabilities、examples、model、systemPrompt、
    tools 多选、skills 多选、methodology 多选、knowledge、cases、limits、delegation 白名单）→ **保存草稿 → 试跑 → 发布版本**
  - **试跑控制台**：输入一句 prompt，直接选当前 Agent 跑（绕过 Router）看 SSE 事件 / artifacts / token。
  - `/admin/tools`：builtin 已注册工具、MCP server 注册 → 发现工具列表 → 启用
  - `/admin/skills`、`/admin/methodologies`、`/admin/knowledge`、`/admin/cases`
  - `/admin/runs`：run 列表 + 路由决策 + trace（谁被路由到、为什么）
- **不重新发版**：所有上述都是 DB 写入 + `registry_revision` 自增 → 请求路径上的缓存（按 revision）自动失效 →
  下一个请求生效。代码里只保留**工具执行器实现**（builtin handlers）；新工具可以走 MCP/HTTP 完全数据驱动。

---

## 4. 与现状的映射 / 可复用资产

| 现有（v1, commit 553eb06） | v2 的去向 |
|---|---|
| `capabilities/coding.ts` + `prompts.ts` + `roles.ts(ROLE_POOL)` + test-gate | **种子 Agent：CodingAgent**（TeamAgent）的 config + 团队角色；原样保留团队内部流程 |
| `capabilities/data-report.ts` | 种子 Agent：DataReportAgent（data-analyst / data-reviewer） |
| `resolveCapability` 关键词打分 | Router 的一个规则层（+ embedding / LLM 分类） |
| `Orchestrator` / `dispatchBatch` | 保留为 TeamAgent 内部编排；也可给 delegate 用 |
| `artifacts` 表 + publish_artifact + ArtifactView | 直接复用；未来 `renderer registry` 让 artifact kind 可扩展 |
| `<phase>` 事件、SSE、`agent_tasks`、`runs` 无 | 事件协议沿用（新增 `agent_switch` / `handoff`） |
| `model-router.ts`（env 映射） | 升级为 model_providers + agent version 的 model 字段（可保留 env 覆盖） |
| `skills.ts` + system-skills/*.md | 迁移为 `skill_defs`（可先文件种子→DB） |
| `eval/`（T1–T7 runner、results） | 沿用；加「同一 prompt 路由对比」评测 |
| DB `sessions/messages` | 不动 |

---

## 5. 分阶段路线图

### Phase 0（已做，v1）— capability 过渡层
- 完成：capability 静态注册（coding / data-report）、artifact 管线、模型路由雏形。
- 定位：**可工作的过渡**，v2 会把它拆成「种子 Agent」。

### Phase 1 — Agent Registry + Kernel 改造（不改变用户体验）【M】
- 新表：`agents` / `agent_versions` / `runs` / `routing_decisions`
- `AgentRegistry`（DB + 带 revision 的缓存）
- 把 `codingCapability` / `dataReportCapability` 序列化成两个 **seed agent version**（config_json）
- `AgentRuntime.run(def)` 从 def 构建 prompt/tools（复用现 orchestrator/agent-loop）；`team` 类型包住现有团队
- Router v1：规则（沿用关键词）读 registry → 选 agent
- 验收：T1–T7 评测仍能跑过（回归）；registry 里能列出 2 个 Agent

### Phase 2 — 资源分离：tools / skills / methodology / cases / knowledge【L】
- `tool_defs` registry：把 builtin 工具登记（含 schema）；runtime 按 `config.tools` 解析
- `skill_defs`：system-skills 迁入 DB（或文件种子 → DB）；按 agent 绑定
- `methodology_defs`：新概念 + prompt 装配
- `case_defs`：案例存储 + 检索（先简单：按 tags/embedding topK）
- `knowledge_bases` + ingest + `knowledge_search` 工具（**先修 embedding API key 401**）
- 验收：用纯配置注册一个「新 Agent」（例如报表美化）——不改代码即可被路由到

### Phase 3 — Admin 控制台 + 发布/版本【M】
- `/admin` 鉴权 + agent list / editor / 试跑 / 发布 / 回滚 / 下拉绑定 tool/skill/methodology/kb/case
- `/api/admin/*` CRUD；audit log；registry revision 热生效
- 验收：管理员在 UI 里 3 分钟创建并发布一个 Agent，用户下一个请求命中它

### Phase 4 — Router v2 + Agent 间通信【M/L】
- Router：embedding（对 AgentCard examples）+ LLM 分类 + 置信度/fallback；`routing_decisions` 可解释
- `delegate_agent` / `handoff_agent` 内核工具；`AgentTaskEnvelope`；`runs.parent_run_id` 任务树
- maxDepth/白名单/防环/超时；`allowedTargets`
- （远期）A2A 兼容端点：`/.well-known/agent-card.json`、tasks/send/get、SSE

### Phase 5 — RAG / 案例 / 评测闭环【M】
- Knowledge ingestion 稳定；case-based few-shot；
- 每个 Agent 版本可对比（离线 eval、路由准确率、artifact 质量 rubric）
- 路由 shadow / canary 权重

---

## 6. 需要你拍板的几个点（建议默认值）

1. **Router 形态**：推荐「内核服务 = 规则 → embedding → LLM 分类」，不是特权 Agent。
   （若你坚持「主 Agent 调度」，也可以把 Supervisor 注册成普通 Agent，走同一套 delegate 机制——不冲突。）
2. **资源存储**：所有资源定义进 SQLite（项目现用）；工具执行器代码仍留在仓库（builtin），
   新工具优先通过 **MCP** 接入（真·免发版）。
3. **A2A**：内部先不引协议 SDK，但信封/卡片字段按它对齐；后期再加 HTTP 端点。
4. **Admin 鉴权**：`ADMIN_TOKEN` 环境变量 + httpOnly cookie；默认只本机可访问；写操作 audit。
5. **v1 capability 代码**：保留（把 coding/data 变成种子数据）→ 逐步由 registry 取代后删除。
6. **优先级**：如果只想先看到效果，建议最小闭环：
   **Phase 1 (registry seed + runtime) → Phase 3 的最简 admin（agent 表单 + 发布）→ Router 读到新 agent**；
   资源库（Phase 2）可以先从 tools/skills 两样开始，methodology/knowledge/cases 稍后。

---

## 7. 风险 & 对策

- **路由选错** → 可解释 routing 记录、confidence 阈值 + fallback、管理员 pin、canary 权重、A/B 对比。
- **动态注册的安全面**：管理员能挂工具 = 能跑命令。对策：admin 仅限你、audit log、tool 权限标注（sandbox/网络）、
  Agent 级 allowedTargets、delegate 深度/预算限制。
- **schema 演进**：agent_versions 不可变快照 + version 号，旧 run 可回放。
- **Prompt/知识注入**（恶意文档 via RAG/skill）：标记来源、隔离处理、限制工具权。
- **成本**：路由分类多一次 LLM 调用（可缓存/用便宜模型）；delegate 子任务要预算。
- **过度设计**：按阶段推进，每阶段都有可验收产物（先 registry，不先 UI/协议）。

---

## 8. 参考链接

- A2A Protocol Specification — https://a2a-protocol.org/latest/specification/
- MCP Architecture — https://modelcontextprotocol.io/docs/learn/architecture
- OpenAI Agents SDK: Orchestration and handoffs — https://developers.openai.com/api/docs/guides/agents/orchestration
- langgraph-supervisor — https://pypi.org/project/langgraph-supervisor/
- Anthropic: Building agents with Agent Skills — https://claude.com/resources/articles/building-agents-with-skills-equipping-agents-for-specialized-work
- Dify v1.0 Plugin Ecosystem — https://dify.ai/de/blog/dify-v1-0-building-a-vibrant-plugin-ecosystem
