# LlmGate —— 统一 LLM 调用调度层 + Session 互斥（2026-12-27）

多用户 / 多子 Agent 并发调用的保护层。**不**把 key 分给 Agent，而是给「每次真实模型请求」发租约。

- `src/agent/llm-gate.ts`：调度器（槽位 / 队列 / 优先级 / 老化 / 超时 / 429 cooldown / 熔断 / stats）
- `src/agent/llm-gate-middleware.ts`：AI SDK `wrapLanguageModel` middleware（在 doGenerate/doStream 拿租约）
- `src/lib/deepseek.ts`：`createDeepseek(apiKey)` 返回的 model 自动套上 middleware（所有 LLM 调用点自动生效）
- `/api/admin/llm-gate`（admin cookie）：实时 stats
- `/api/hello` session 互斥（`taskManager.tryClaim` 原子占位）+ QQ 409 回退

## 1. 为什么是「每次 HTTP 请求」的租约

`streamText` 一次调用会跑多个 step（`stopWhen: stepCountIs(maxSteps)`），中间夹着 E2B 命令 / 子 Agent（可能几分钟）。
真正占 DeepSeek 并发的是**每一步的 HTTP 模型请求**，不是整个 streamText。

→ 用 AI SDK 的 middleware 包住 model：

```
wrapGenerate → gate.acquire → doGenerate() → finally release
wrapStream   → gate.acquire → doStream() → 返回包过的 ReadableStream
               （读完 / 出错 / cancel → release）
```

`streamText` 的每一步 = 一次 `doStream` = 一次 acquire → **工具执行期间不占槽**，也不会死锁（主 Agent 等子 Agent 时它没占槽）。
`llmContext` 通过 `AsyncLocalStorage` 传：`runWithLlmContext({ sessionId, label, priority }, () => streamText(...))`。

调用点（4 处 `generateText` + 1 处 `streamText`）：
- `agent-loop.ts` streamText：`llmContext` 由 runner 传（主 main→high；orchestrator 子 Agent→normal，sessionId=主 session）；
- `router.ts` LLM 分类：`{ label:'router', priority:'high', sessionId }`；
- `session-arbiter.ts`：`{ label:'session-arbiter', priority:'high', sessionId }`；
- `context.ts` 两处摘要：`{ label:'summarize', priority:'low' }`。
- 全部设 `maxRetries: 0` → 重试统一交给 LlmGate。

## 2. 队列规则

`acquire(ctx, signal)`：
- 有空槽且通过约束 → 立即发 Lease（id / acquiredAt / waitedMs / release()）。
- 否则入队：FIFO + 优先级 + 老化；等待超 `queueTimeoutMs` → `LlmQueueTimeoutError`；`AbortSignal` → 移除 + reject。

选择下一个（pump）：
1. **有效优先级 = 基础优先级 + 已等待时长 / agingMs（上限 +4）**：
   - high=2、normal=1、low=0；等 30s 加 1 级 → 防饿死（不是「超时的人全部跳队」）。
2. 同分 → 入队早的优先（FIFO）。
3. **per-session 上限**（`LLM_SESSION_MAX_CONCURRENCY`=4）：该 session 当前在飞 >=4 → 跳过它，服务别的 session（一个会话的 3 个 coder 不能把 8 个槽全占）。
4. **低优预留**：low 只在 `inflight < maxConcurrency - lowReservedSlots`（8-2=6）时放行；给 high 留 2 个槽。
5. 全局 `cooldownUntil` / `circuitOpenUntil` 生效时，队列等待到时间点再 pump（定时器）。

基础优先级：router / session-arbiter / 主 Agent 每步 = high；子 Agent（planner/coder/reviewer/…）= normal；摘要 = low。

`release(lease)` 幂等；租约带 TTL 兜底（`LLM_LEASE_TTL_MS` 15min，忘 release 自动回收 + warn）。

## 3. 重试 / 429 / 熔断

- 可重试：429、408、409、5xx、网络错误（ECONNRESET / fetch failed 等）；不可重试：其他 4xx、`LlmQueueTimeoutError`、Abort。
- 退避：`baseBackoffMs * 2^attempt + 0~20% jitter`，上限 `maxBackoffMs`；有 `Retry-After` 头则按它（截到 maxBackoff）。
- **429 → 全局 cooldown** `cooldownUntil = now + max(retryAfter ?? rateLimitCooldownMs)`：同账号所有请求都等冷却结束
  （DeepSeek 并发是账号级，同一个账号换 key 没用）。新的 acquire 会被定时器等到冷却结束。
- **连续失败 >= circuitFailureThreshold（5）→ 熔断 circuitOpenMs（30s）**（acquire 等到时间点再放行）；成功后清零。
- 流式只在 `doStream()` 返回流**之前**重试；流一旦开始 → 不重试（避免重复输出），交上层 orchestrator 的 task 级重试。
- 超时/取消不重试。

## 4. 配置（env，均有默认）

| env | 默认 | 含义 |
|---|---|---|
| `LLM_MAX_CONCURRENCY` | 8 | 进程内同时 LLM 请求上限（DeepSeek 账号上限 2500/500，8 是自我约束） |
| `LLM_SESSION_MAX_CONCURRENCY` | 4 | 单 session 上限（主 1 + 子最多 3） |
| `LLM_QUEUE_TIMEOUT_MS` | 120000 | 排队最长等待 |
| `LLM_LEASE_TTL_MS` | 900000 | 租约兜底 TTL |
| `LLM_AGING_MS` | 30000 | 每等 30s 有效优先级 +1 |
| `LLM_LOW_RESERVED_SLOTS` | 2 | 给 high 预留的槽（low 只能用剩下的） |
| `LLM_RETRY_MAX` | 2 | 重试次数 |
| `LLM_RETRY_BASE_MS` / `LLM_RETRY_MAX_DELAY_MS` | 1000 / 30000 | 退避 |
| `LLM_429_COOLDOWN_MS` | 30000 | 429 冷却（无 Retry-After 时） |
| `LLM_CIRCUIT_FAILURES` / `LLM_CIRCUIT_OPEN_MS` | 5 / 30000 | 熔断 |

## 5. Session 互斥（`/api/hello`）

`src/lib/task-manager.ts` 新增：
- `tryClaim(sessionId): boolean` — **同步原子** check-and-set：已在 running → false；否则置 running 返回 true。
- `releaseClaim(sessionId)` — 占位后任务启动前抛错 → 置 aborted（释放）。

`/api/hello`：
1. 解析 `currentSessionId` 后立刻 `if (!taskManager.tryClaim(id)) return 409 {error:'该会话有任务正在运行，请稍候再试', code:'SESSION_BUSY'}`。
2. 其后全部逻辑包在 try/catch 中：`sessionClaimed` 直到 `runAgent()` 拿到 stream 之前都是 true → 抛错时 `releaseClaim`；
   拿到 stream 后 `sessionClaimed=false`（后续由 `taskManager.start/finish` 接管）。
3. `/api/hello` 之前已有 `taskManager.start(...)`（DB taskStatus 写入）保留。

QQ 入站：
- 原有 busy 预检（`taskManager.get(targetSession)==='running'`）仍保留（先回 busy，省一次 ack）。
- 新增：`fetch('/api/hello')` 返回 **409** → 回「上一条消息还在处理中…」（`msg_seq=2`），status=`busy`（覆盖预检与占位之间的竞态）。

实测（runtime smoke）：
- 同一 session 第二请求 → `409 {"error":"该会话有任务正在运行，请稍候再试","code":"SESSION_BUSY"}` ✓
- 任务正常完成（1+1 等于 2）✓；gate `granted=2 released=2 inflight=0`（router 分类 1 + 主 stream 1）✓

## 6. 观测

`GET /api/admin/llm-gate`（需 admin cookie；无 cookie 401）→
```
{ config, inflight, queueLength, cooldownRemainingMs, circuitOpenRemainingMs,
  counters:{granted,released,queueTimeouts,aborted,leaseTtlReclaimed,retries,rateLimitErrors},
  waitMs:{count,p50,p95,max}, inflightList:[{id,sessionId,label,priority,acquiredAt,waitedMs}] }
```
脚本：`node scripts/llm-gate-smoke.mjs`（登录 + stats）、`node scripts/llm-gate-hello-smoke.mjs`（真实任务 + 409 互斥检查）。

## 7. 测试

- `tests/llm-gate.test.ts`（14）：maxConcurrency、per-session 上限、release 幂等、normal>low、老化反超、低优预留、超时、abort、TTL、429 cooldown、熔断、错误分类、backoff、ALS。
- `tests/llm-gate-middleware.test.ts`（9）：wrapGenerate 串行/租约、429 重试、400 不重试、重试耗尽、排队超时不重试；wrapStream 流未读完持租约、读完释放、cancel 释放、流错误释放、doStream 500 重试、多步两次 doStream=两次 acquire。
- `tests/task-manager-claim.test.ts`（2）：tryClaim 原子、releaseClaim。
- `tests/qq-inbound.test.ts` 新增 1 个：/api/hello 409 → 回 busy（seq=2）+ status=busy。
- 全量：**17 files / 149 tests 全过**；`tsc` 0；`npm run build` 成功。

## 8. 限制 / 后续

- 进程内状态：多实例各自 8 个槽（全局会超）；要全局需 Redis 实现或 LiteLLM/GPT-Load 网关。
- 当前仍 1 个 DeepSeek key（账号级）；多账号 key 池的 `capacity unit` 抽象未实现（只有 1 个 unit）。
- 半开探测/熔断比较简化；cooldown 是全局（同账号）。
- 未设置 `user_id`（KVCache/内容安全隔离可选）。
- 排队超时后的用户提示：QQ 走现有任务 error 回复 / 错误提示；Web 显示 SSE error。
