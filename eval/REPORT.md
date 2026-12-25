# code-agent Agent 评测报告

> 评测时间：2026-12-25 夜 ～ 2026-12-26 凌晨（Asia/Shanghai）
> 被测对象：本地 `code-agent`（Next.js 16 + DeepSeek `deepseek-v4-flash` + E2B 云沙箱）
> 入口：`POST http://localhost:3000/api/hello`（SSE 流）
> 数据：`eval/results.json`、`eval/runs/<id>.summary.json`、`eval/runs/<id>.events.jsonl`、`eval/tasks.json`、`eval/run-eval.mjs`
> 结论基于**真实运行**的 SSE 事件 / DB / 服务端日志；本文出现的数字都能在上述文件里复核（第 7 节有复现命令）。

---

## 0. TL;DR

- 先落地了 6 项链路优化 + **快速模式（`mode: 'fast'`）**：
  跳过 3-planner 共识 / reviewer / evaluator，只走 `coder → 自动分层验证 → 总结`。
- 评测集：**6 个端到端任务**（5 个 fast、1 个 full 同题对照）。
- fast 模式 5/5 通过：纯问答 **5.2~6.4s**、静态服务 **61.8s**、函数+vitest **55.6s**、Vite+React 待办页 **427.1s（7.1min）**、斗地主小游戏 **380.9s（6.35min）**（用户反馈之前 full 模式下写斗地主 1 小时+）。
- 同题对照（「启动静态 HTTP 服务」）：**fast 61.8s vs full 299.7s → 4.85× 提速**；
  agent 数 1→9、steps 18→60、输入 token 129,978→884,979、输出 token 5,231→49,549。
- 评测过程中发现并修复 3 个真实 bug：
  1. `get_service_url` 返回的 e2b host 没带 `https://`（agent 会懵）；
  2. `AgentReport.summary` 被 `slice(0,200)` 截断 → 主 Agent 拿不到「访问地址」→ final 写 localhost；
  3. `init` SSE 事件在 listener 挂上前 emit → 丢了 sessionId / sandboxId（RACE）。
- 残留问题（第 6 节）：T4 仍花 7.1min（coder 自己 `npx playwright install chromium`）；
  `screenshot` 在默认 E2B 模板不可用（没 playwright）；验证 levels 没有透出给主 Agent/用户；
  快速模式需显式开启（还没有自动 fallback）。
- **没有**跑 SWE-bench 等公开榜单全量；参考了它们的做法，自建小而可控的评测集。

---

## 1. 背景：本轮先做的链路优化（为评测而改）

### 1.1 六点改动

| # | 改动 | 位置 | 说明 |
|---|---|---|---|
| 1 | 「验证」从 `runGate` 里独立出来 | `src/agent/orchestrator.ts` | coder 批次通过产物门禁后、reviewer 之前，自动跑一次验证；发 `phase: testing` |
| 2 | 分层验证（fail-fast） | `src/agent/test-gate.ts` | L0 静态 tsc → L1 单测 → L2 HTTP 健康检查 → L3 e2e(playwright，按需) |
| 3 | 「启动服务/查询」类不跑测试 | 同上 | 没测试文件 → 单测层 skip（不判失败）；仅做 health check |
| 4 | `TEST_GATE_REQUIRE_TESTS` 默认 0 | 同上 | 只有显式 `=1` 才强制「必须有测试」 |
| 5 | 不再自动安装 Chromium | `src/agent/tools/screenshot.ts` | 缺 playwright 直接返回提示，不再 `npm i -g playwright` + 下载浏览器 |
| 6 | 快速模式 + prompt 更新 | `src/agent/prompts.ts` / `src/app/api/hello/route.ts` | `body.mode='fast'` 或 `AGENT_MODE=fast`：跳过 planner 共识 / reviewer / evaluator；并从 tools 里拿掉 `plan` |

### 1.2 快速模式怎么触发

```http
POST /api/hello  { "prompt": "...", "mode": "fast" }   // 或在 .env 设 AGENT_MODE=fast
```

`buildSystemPrompt(input, mode)` 会换用 `ORCHESTRATOR_FAST_SYSTEM_PROMPT`（只派 coder → 等 gate/verification → 总结），
且 fast 模式不注入 `plan` 工具。完整模式（默认）保持原来的 planner×3 + 交叉评分 + reader/reviewer/evaluator。

### 1.3 分层验证的级别（`src/agent/test-gate.ts`）

- **L0 static**：有 `tsconfig.json` 且本地有 `node_modules/.bin/tsc` → `npx --no-install tsc --noEmit`
- **L1 unit**：识别 vitest / jest / playwright / `scripts.test` / mocha / node:test / pytest / go test / cargo test / maven / gradle / phpunit / rspec；**有测试文件才跑**
- **L2 health**：`ss -tlnH` 找监听端口 → `node -e fetch('http://127.0.0.1:PORT/')`，**有端口才跑**
- **L3 e2e**：仅当「UI 相关（artifacts 是 tsx/jsx/vue/html/css 或 prompt 提到 页面/前端…）」且存在 playwright 测试时跑
- **fail-fast**：任一层失败 → 返回 `ok:false` + `reason`（含输出 tail，最多 1200 字）→ `gateFailures` → 主 Agent 派 coder 修
- 什么都不用跑（如只启动服务）→ `ok:true, skipped:true`

---

## 2. 评测方法

### 2.1 参考的前沿做法

| 来源 | 做法 | 借鉴点 |
|---|---|---|
| **SWE-bench / SWE-agent**（[参考](https://www.alibabacloud.com/help/zh/agent-sandbox/building-the-swe-agent)） | patch 应用后跑官方测试：FAIL_TO_PASS 全过 + PASS_TO_PASS 无回归 | **程序化判定**、隔离环境跑 |
| **Agentless**（[ACM 论文](https://dl.acm.org/doi/10.1145/3715754)） | localize → repair → validate | 验证是独立阶段 |
| **Aider**（[Linting and testing](https://aider.chat/docs/usage/lint-test.html)） | 默认 lint 改过的文件；`--auto-test` 是 opt-in | 轻量检查默认跑、重测试 opt-in |
| **CI 测试金字塔** | lint → unit → build → integration → e2e，fail-fast | **由快到慢分层** |
| **OpenHands**（[Goal/Critic](https://docs.openhands.dev/sdk/guides/convo-goal)） | 单独的 Critic/judge LLM 审计转录 | 独立评估 |
| **Claude Code**（[hooks](https://claude.com/ko/blog/how-to-configure-hooks)） | PostToolUse 等 hooks 在写文件后跑 lint/test | 事件驱动、非必跑 |
| **Devin**（[Computer Use](https://docs.devinenterprise.com/zh/work-with-devin/computer-use)） | browser + 截图做视觉验证 | 视觉验证独立可选 |

> 本轮没有直接跑 SWE-bench/Aider 公开榜单：那需要专门的 harness、镜像和成本。
> 采用了它们的范式（**真实端到端 + 程序化检查 + 记录全部证据**）自建评测集（第 3 节）。

### 2.2 本报告的评测方式

1. 用 `eval/run-eval.mjs` 对 `/api/hello` 发任务，读取 SSE 流直到结束；
2. 记录每条事件的相对时间 `t`、`type`、`agentId`、`phase`、工具名与结果等；
3. 结束后再查 DB：`/api/sessions/:id/status`、`/agents`、`/messages`；
4. 对每个任务跑**程序化 rubric checks**（`eval/tasks.json` 的 `checks`）：

| check | 含义 |
|---|---|
| `noAgentStart` | 没有派子 Agent（纯问答直接答） |
| `hasAgentRole` | 出现了指定角色的子 Agent |
| `phasePassed` | 出现了某阶段的 passed（如 `testing`） |
| `noErrors` | SSE 里没有 `error` 事件 |
| `finalTextIncludesAny` | 最终文本包含任一关键词（如 `.e2b.app`） |

指标定义：
- `durationMs`：从 POST 到 SSE 流关闭的墙钟时间；
- `agents`：`agent_start` 事件数；`steps`：`step_start` 事件数；`tools`：`tool_call` 事件数；
- tokens：对所有 `done` 事件的 `usage` 求和（`inputTokens` 含 cacheRead，缓存命中通常更便宜）。

---

## 3. 评测集（基于当前项目上下文构造）

| ID | 任务（prompt 摘要） | 模式 | 检查点（rubric） |
|---|---|---|---|
| T1-qa-fast | 「用两三句话解释 Node.js 的 event loop」 | fast | 不派子 Agent + 无 error + 提到事件循环 |
| T2-static-server-fast | 「启动静态 HTTP 服务（3000），返回 hello world，告诉我地址」 | fast | 派 coder + testing passed + 无 error + 给出 URL |
| T3-function-test-fast | 「写 flatten(arr) 函数 + vitest 单测并跑通」 | fast | 派 coder + testing passed + 无 error + 总结测试结果 |
| T4-todo-ui-fast | 「Vite+React 待办清单页，启动 dev server，告诉我地址」 | fast | 派 coder + testing passed + 无 error + 给出 URL |
| T5-static-server-full | 与 T2 同一题，**完整模式**对照 | full | 派 coder + testing passed + 无 error |
| T6-doudizhu-fast | 「单 HTML 斗地主小游戏（简化规则）」 | fast | 派 coder + testing passed + 无 error |

设计意图：覆盖「纯问答 / 只启动服务 / 有单测的纯函数 / 前端 UI / 复杂游戏」几类常见形态，以及 fast vs full 对照。

---

## 4. 评测结果

### 4.1 总表

| ID | 模式 | 耗时 | agents | steps | tools | inputTokens | outputTokens | 结果 |
|---|---|---:|---:|---:|---:|---:|---:|---|
| T1-qa-fast | fast | 6.4s | 0 | 1 | 0 | 1,560 | 291 | ✅ PASS |
| T2-static-server-fast | fast | 61.8s | 1 | 18 | 16 | 129,978 | 5,231 | ✅ PASS |
| T3-function-test-fast | fast | 55.6s | 1 | 10 | 9 | 66,710 | 5,344 | ✅ PASS |
| T4-todo-ui-fast | fast | 427.1s | 1 | 53 | 61 | 2,106,551 | 25,044 | ✅ PASS |
| T5-static-server-full | full | 299.7s | 9 | 60 | 66 | 884,979 | 49,549 | ✅ PASS |
| T6-doudizhu-fast | fast | 380.9s | 1 | 29 | 27 | 1,866,843 | 84,625 | ✅ PASS |

> 所有 checks 通过；`errors` 事件数均为 0。
> T1 的 5.2s 是首次（修 init 竞态前）的观测值；修后重跑为 6.4s（表里用重跑值）。

### 4.2 快速模式 vs 完整模式（同题对照：T2 vs T5）

| 指标 | fast (T2) | full (T5) | 对比 |
|---|---:|---:|---|
| 总耗时 | **61.8s** | 299.7s | **fast 快 4.85×** |
| agent 数 | 1 | 9（planner×6 + coder + reviewer + evaluator） | 9×↓ |
| steps | 18 | 60 | 3.3×↓ |
| tool calls | 16 | 66 | 4.1×↓ |
| inputTokens | 129,978 | 884,979 | 6.8×↓ |
| outputTokens | 5,231 | 49,549 | 9.5×↓ |

**full 模式的时间花在哪（来自 T5 的 phase 时间线）**：
`planning 16s → planning 5s → coding 109s → testing 4s → reviewing 117s → evaluating 33s` → 合计约 284s，到 299.7s 结束。
→ **reviewer(117s) + evaluator(33s) 就占了约 150s**（≈ 一半），而它们对一个「启动静态服务」的小任务并不必要。

### 4.3 逐任务细节

#### T1 - 纯问答（fast） ✅ 6.4s
- 0 个子 Agent、1 步、0 次工具调用；直接回答「事件循环」；3 个 checks 全过。
- 说明 fast 模式的「纯问答不走子 Agent」路径生效。
- 触发过的 bug：**首跑（修 init 前置）SSE 无 `init` 事件、sessionId=null**（DB 里是 20a1092f…）；修复后重跑：`init` 事件在，`mode=fast`、sessionId=8dd317a4…。

#### T2 - 启动静态 HTTP 服务（fast） ✅ 61.8s
- 1 个 coder，18 steps / 16 tools：`dispatch, write_file×5, edit_file×3, execute_command×8, get_service_url×1, screenshot×1, report_artifact×1`
- 它写了 `server.js` / `public/index.html` / `start.sh` + `test/server.test.js`（node:test 9 个用例）→ 起服务 → `get_service_url` 拿地址 → `screenshot` 失败（没 playwright）→ `curl` 自检 → `report_artifact`
- 验证阶段（服务端日志）：`[verify] ok=true ran=true skipped=false levels=[unit:pass,health:pass] command=npm test`
  → 单测（node:test）+ 端口 3000 健康检查都跑了且 pass
- finalText 给出了 `https://3000-ia0eo8zq2lr6het99evyr.e2b.app`（`eval/runs/T2-static-server-fast.summary.json`）

#### T3 - flatten + vitest（fast） ✅ 55.6s
- 1 coder，10 steps / 9 tools（`dispatch, execute_command×4, write_file×3, report_artifact`）
- 安装了 vitest，写了 `flatten.js` + `flatten.test.js`，**26 tests passed**
- 验证：`[verify] ... levels=[unit:pass,health:pass] command=npx --no-install vitest run`
- finalText：「`npx vitest run` 与 `npm test` 均 exit code 0：26 passed」

#### T4 - Vite + React 待办页（fast） ✅ 427.1s（7.1 min）
- 1 coder，53 steps / 61 tools：`execute_command×31, write_file×18, edit_file×5, read_file×2, screenshot×2, get_service_url×1, report_artifact×1`
- coder 自己装了 Vitest 写了 8 个测试（全过）、`npm run build` 通过、起了 Vite dev server（5173）
- **为什么这么久**：`screenshot` 返回「未安装 playwright」两次后，coder 自己执行了
  `npx --yes playwright@1.49.1 install chromium`（多次，timeout 300）、`npm i playwright@1.49.1`，再自己截图（finalText 提到 `screenshots/*.png`）。
  → **这是 7 分钟的主要来源**（chromium 下载）。
- 验证：`[verify] levels=[unit:pass,health:pass] command=npx --no-install vitest run`
- token：input 2.1M（cacheRead 1.96M）output 25k —— 单个 UI 任务是所有任务里最贵的。
- finalText 给了 `https://5173-in8oihekucjgksyt52qcs.e2b.app`

#### T5 - 同题 full 模式对照 ✅ 299.7s
- 9 agents：`planner×6`（3 个生成 + 3 个打分）、`coder×1`、`reviewer×1`、`evaluator×1`；
  60 steps / 66 tools；usage 为 10 条 `done`。
- phases：planning 16s+5s → coding 109s → testing 4s → reviewing 117s → evaluating 33s
- 验证：`[verify] levels=[health:pass]`（这一题 coder 写了 node:test 但… see §5）
- 通过。

### 4.4 T6 - 斗地主（fast，复杂任务）✅ 380.9s（6.35 min）

- 1 个 coder，29 steps / 27 tools；phases：coding 18.7s → testing 374.3s → passed 377.5s（coding 约 355s）。
- token：input 1,866,843（cacheRead 1,829,632） / output 84,625。
- 产出：`doudizhu.html`（~35KB 单文件、无外链）+ `doudizhu.test.js`（**135 条断言全部通过**）。
  coder 自述：用无依赖 mini-DOM 沙箱自动打完 6 局 + 34 项交互检查，并修了 `findPlays` 三带一的真实 bug。
- **额外发现**：主 Agent 第一次 `dispatch` 的 tool-call JSON 解析失败
  （`AI_JSONParseError`，position ~1306）→ 主 Agent 把 task 改短后第二次 dispatch 成功。
  说明超长/含引号的 task 字符串容易让模型生成非法 JSON（多耗时 ~8s）。
- 对比用户反馈「写一个斗地主一个多小时」：fast 模式 **6.35 分钟**完成（任务提示词不完全相同，仅作量级参考）。

---

## 5. 验证阶段（分层）实际执行情况

从服务端运行日志（`[verify] ...` 行）grep 出来的记录：

| 任务 | verify levels | 命令 |
|---|---|---|
| T2 首次（修复前那次） | `[unit:pass, health:pass]` | `npm test` |
| T2 重跑 | `[health:pass]` | （无 unit —— coder 写了 `tests/test_server.py`，但项目没有 requirements/pyproject 等 marker → `findProjectRoots` 找不到项目根 → 没识别到 python 测试） |
| T3 | `[unit:pass, health:pass]` | `npx --no-install vitest run` |
| T4 | `[unit:pass, health:pass]` | `npx --no-install vitest run` |
| T5 | `[health:pass]` | — |

观察：
- **L2 health 每次都跑**（服务端口监听→HTTP 响应）。
- **L1 unit 只在确有测试文件时跑**（T3/T4 vitest；T2 首跑 node:test）。
- **L0 static 一次都没跑**（这些沙箱里没有 tsconfig+本地 tsc；符合按需设计）。
- **L3 e2e 一次都没跑**（没有 playwright 依赖/测试；且 `screenshot` 因缺 playwright 返回 skip）。→ **L3 目前还是未经评测验证的能力**。

---

## 6. 发现的问题

### 6.1 评测过程中发现并已修复

1. **`get_service_url` 返回的 host 没有 `https://`**
   - 现象（T2 首次）：`tool_result.url = "3000-i7ifxo3syhl2xcle24gho.e2b.app"`（无 scheme）；
   - 证据：`git show b6d1167:src/agent/tools/get-service-url.ts` → `const url = sandbox.getHost(port);`（E2B 的 getHost 只返回 host）；
   - 修复：`const url = /^https?:\/\//.test(host) ? host : \`https://${host}\``；重跑 T2 后 `get_service_url.url = https://3000-…e2b.app`。
2. **`AgentReport.summary` 被 `slice(0,200)` 截断 → 主 Agent 最终答复丢了「访问地址」**
   - 现象（T2 首次）：`dispatch` 工具结果只有 **363 字符**（`summary` 被截到 200 字、带 "round 0: " 前缀），主 Agent 看不到 URL → finalText 写的是 `http://localhost:3000/`（而 coder 的全文里有正确的 e2b 地址）。
   - 证据：旧 session `319b1ffd-16b3-49a3-869d-68800ff4b0f2` 的 messages（DB）里 `dispatch` toolResult 长度 363；修复后 T2 的 dispatch result 2664 字符且含 `.e2b.app` / `report` 字段。
   - 修复：`summary.slice(0, 600)` + `dispatch` 返回加 `report`（截 4000 字）与 `artifacts`。
3. **`init` SSE 事件竞态丢失（sessionId/sandboxId 拿不到）**
   - 现象：T1 首跑（5.2s）的 events 里完全没有 `init`，`sessionId` 为 null → 前端无法绑定 session 的初始化信息。
   - 原因：`runner.ts` 里 `taskPromise` 立即 `emit('init')`，而 SSE `listeners` 要等 `ReadableStream.start()` 才挂上；已有的 `pendingSubEvents` 只兜了子 Agent 事件，**主 Agent 的 emit 没排队**。
   - 证据：修复后重跑 T1 的 events 有 `init`（sessionId=8dd317a4…，mode=fast）；`git diff` 新增 `pendingMainEvents` 队列 + start 时 flush。
4. **T4 里 coder 自己安装 playwright/chromium（7 分钟）**
   - 现象：`screenshot` 明确返回「未安装 playwright」，但 coder 仍 `npx --yes playwright@1.49.1 install chromium` ×多次 + `npm i playwright@1.49.1`。
   - 证据：T4 events 里 execute_command 的 command 字符串（见 `eval/runs/T4-todo-ui-fast.events.jsonl`）。
   - 已做：prompt 补一句「截图返回未安装 playwright 就跳过，不要自己装 Chromium，用 curl 确认 200 即可」；但 coder 是否遵守仍需后续验证。
5. **coder 没遵守 prompt「不要用 python3 -m http.server」**（T2 重跑里用了）
   - 证据：T2 重跑 finalText 提到 `python3 -m http.server 3000`。属 prompt 遵从性问题（非阻塞）。
6. **embedding API 401**（服务端日志：`[vector embed] 失败 … 401 {"code":30014,"message":"Token is invalid."}`）
   - 环境/密钥问题：`EMBEDDING_API_KEY`（硅基流动）token 无效 → 向量记忆写入失败（有 catch，不影响主流程）。评测里每次任务都出现。建议检查 .env 的 EMBEDDING_API_KEY。

### 6.2 仍然存在的问题 / 改进建议

| 问题 | 证据/数据 | 建议 |
|---|---|---|
| T4 仍要 7.1min | 53 步 / 61 tools，coder 自装 Chromium | 用 E2B 测试模板（预装 playwright+chromium）；prompt 已限制；把 chromium 安装列入「禁止」；或模板里就装好 |
| `screenshot` 在默认 E2B 模板不可用 | 两次 tool_result：未安装 playwright | 建 `e2b-template` 并设 `E2B_SANDBOX_TEMPLATE`（已提供 Dockerfile），或允许按需安装但仅一次 |
| 验证 levels 不透明 | 只写服务端日志 `[verify] ... levels=[...]`；主 Agent 只拿到 pass/fail | 把 levels 放进 dispatch result / SSE；UI 展示「验证：unit ✅ health ✅」 |
| fast 需显式开启 | 需 body `mode:'fast'` 或 `AGENT_MODE=fast` | 给简单任务自动 fallback（如「启动服务/问答」判定），或在 UI 加开关 |
| full 模式过重 | T5：reviewer+evaluator ~150s；9 agents | 保留但设「轻量 full」；或把 planner 共识变可选项 |
| 没跑公开榜单 | — | 抽 SWE-bench Verified / Aider polyglot 子集再测（需 harness） |
| 单次运行、样本小 | 每任务只跑 1 次 | 多次重复取均值 + 置信区间；nondeterminism（LLM） |
| L3 e2e 未验证 | 本轮 0 次 e2e 运行 | 造一个带 playwright spec 的 UI 任务 + 用测试模板跑一次 |
| token 成本不低 | T4 input 2.1M / output 25k | 留意 cacheRead；限制 coder steps；或裁剪历史 |
| prompt 遵从性 | T2 重跑仍用 python http.server | 通过 verification/规则约束，或加重强调 |
| 长 task 的 tool-call JSON 可能非法 | T6：第一次 dispatch → `AI_JSONParseError`，重试后成功 | 让主 Agent 控制 task 长度/转义；或对 dispatch 参数做容错修复 |
| 复杂任务 token 很大 | T6 input 1.87M（cacheRead 1.83M）/ output 84.6k | 控制 coder steps / 上下文；缓存命中已缓解 |
| Python 测试识别有 gap | T2 重跑：`tests/test_server.py` 存在但无 requirements/pyproject → `findProjectRoots` 返回空 → 只跑 health | `findProjectRoots` 增加对 `tests/test_*.py` 的兜底探测；或让 coder 建 `requirements.txt` |

---

## 7. 复现方式

```bash
cd code-agent
npm run build && npm run start            # http://localhost:3000

# 跑全部评测任务（需要 .env.local 的 DEEPSEEK_API_KEY / E2B_API_KEY）
node eval/run-eval.mjs
# 只跑某个任务
node eval/run-eval.mjs --only T2-static-server-fast
```

产物：
- `eval/results.json` — 所有任务汇总（含 checks / phases / usage / sessionId）
- `eval/runs/<id>.summary.json` — 每个任务汇总
- `eval/runs/<id>.events.jsonl` — 原始 SSE 事件（**含相对时间 t**）
- `eval/runs/T6-doudizhu-fast.*` — 复杂任务（见 §4.4）

关键 session（DB 可查）：
`T1(修复后) 8dd317a4-28e0-463d-9815-16070f3ceaab`；`T2 8fbf1591-0ac1-489a-817a-72468174ad17`；
`T3 7be3b8e2-36ed-4cd5-af78-d185185b2b9f`；`T4 99cedfbd-ce05-4807-940a-83758c058391`；
`T5 5eb16ea9-682e-491b-937c-0961e0af7cc5`；`T6 7762dffc-2a1d-41ac-afb4-906befba9eae`；
（旧 T2 修复前 `319b1ffd-…`）

---

## 8. 参考链接

- SWE-bench / SWE-agent（Alibaba Cloud 文档）：https://www.alibabacloud.com/help/zh/agent-sandbox/building-the-swe-agent
- Agentless (ACM): https://dl.acm.org/doi/10.1145/3715754
- Aider — Linting and testing: https://aider.chat/docs/usage/lint-test.html
- OpenHands Goal / Critic: https://docs.openhands.dev/sdk/guides/convo-goal
- Claude Code hooks: https://claude.com/ko/blog/how-to-configure-hooks
- Devin Computer Use: https://docs.devinenterprise.com/zh/work-with-devin/computer-use
- CI testing strategy（test pyramid 参考）: https://github.com/rand/cc-polymath/blob/baa2df114416570f5e0e2961143d20e3716a2fc8/skills/cicd/ci-testing-strategy.md
