# 测试门禁 · 截图审查 · 测试模板

> 2026-12-25 更新：验证改造为「分层验证 + 按需」；新增快速模式；见 §0。

## 0. 分层验证（`src/agent/test-gate.ts`）

`Orchestrator` 在 **coder 批次产物门禁通过后、reviewer 之前** 自动跑一次「验证」阶段（发 `phase: testing`）。
不再像以前那样每个 coder 批次都要求「必须有测试 + 跑整个测试套件」。

| 级别 | 何时跑 | 做什么 |
|---|---|---|
| **L0 static** | 有 `tsconfig.json` 且本地有 `node_modules/.bin/tsc` | `npx --no-install tsc --noEmit` |
| **L1 unit** | 检测到测试框架且有测试文件 | vitest / jest / playwright / `scripts.test` / mocha / node:test / pytest / go test / cargo test / maven / gradle / phpunit / rspec |
| **L2 health** | `ss -tlnH` 有监听端口 | 逐个 `http://127.0.0.1:PORT/` 探活（node fetch，<500 算通） |
| **L3 e2e** | **UI 相关**（artifacts 是 tsx/jsx/vue/html/css 或 prompt 含 页面/前端…）且 deps 有 playwright 且有测试文件 | `npx --no-install playwright test` |

- **fail-fast**：已跑的任一层失败 → 整体 `ok:false` → `gateFailures`（含输出 tail）→ 主 Agent 派 coder 修。
- **按需**：什么都不用跑（比如只是启动服务）→ `ok:true, skipped:true`。
- **不再强制有测试**：`TEST_GATE_REQUIRE_TESTS` 默认 `0`（设 `1` 才要求必须有测试且真的跑 unit/e2e）。
- `TEST_GATE_TIMEOUT_MS` 默认 240000。

代码：`src/agent/test-gate.ts`（`runTestGate(sandbox, { artifacts, tasks, prompt })`）；
`src/agent/orchestrator.ts` 的 `dispatchBatch` 里 `this.opts.testGate({artifacts,tasks})` 调用；
`src/app/api/hello/route.ts` 的 `testGate` 回调传 `prompt` 并打日志：

```
[verify] ok=true ran=true skipped=false levels=[unit:pass,health:pass] command=npx --no-install vitest run exit=-
```

## 1. 快速模式（`mode: 'fast'`）

```http
POST /api/hello { "prompt": "...", "mode": "fast" }    // 或 .env 里 AGENT_MODE=fast
```

- 换用 `ORCHESTRATOR_FAST_SYSTEM_PROMPT`：**跳过 3-planner 共识 / reviewer / evaluator**；
  主 Agent 直接 `dispatch` coder → 自动验证 → 总结。
- fast 模式不注入 `plan` 工具（避免误调）。
- 默认（不带 mode）仍是完整模式。
- **前端切换**：聊天 header 右上角的「快速 / 完整」分段按钮（`agent-app.tsx` 的 `agentMode` state，
  localStorage `agentMode` 持久化，POST body 带 `mode` 字段；任务运行中禁用；`init` 事件回来时按服务端实际 `mode` 同步）。
  注意：若 `.env` 里 `AGENT_MODE=fast`，环境变量会覆盖前端选择（强制全部 fast）。

实测（2026-12-25，同一「启动静态 HTTP 服务」题）：
fast **61.8s / 1 agent / 18 steps** vs full **299.7s / 9 agents / 60 steps** → 约 **4.85×** 提速。

## 2. `screenshot` 工具

- `src/agent/tools/screenshot.ts`，入参：`url` 或 `port`（port → `sandbox.getHost(port)` 自动拼 https）、
  `path`、`fullPage`、`width`、`height`、`waitMs`。
- 在沙箱里用 Playwright CLI：`playwright screenshot --viewport-size=W,H --wait-for-timeout=N --timeout=30000 --no-sandbox [--full-page] URL PATH`
- **不再自动 `npm i -g playwright` / 下载 Chromium**（太慢）：沙箱没装 playwright 时直接返回提示，
  请用 E2B 测试模板（`e2b-template/`）或在项目里预装。
- 结果：`{ success, imagePath, sandboxId, url, width, height, bytes, message }`；
  前端 `tool-call-card.tsx` 展开时用 `<img src="/api/sandbox?action=image&sandboxId=...&path=...">` 展示。
- `/api/sandbox?action=image` 返回图片原始字节。

## 3. 测试环境模板（E2B）

- `e2b-template/e2b.Dockerfile`：`node:22-bookworm-slim` + typescript/tsx/pnpm + vitest/jest/
  @playwright/test/playwright + Chromium（`PLAYWRIGHT_BROWSERS_PATH=/ms-playwright`）+ pytest + golang-go。
- 构建：`e2b template create code-agent-test -d e2b-template/e2b.Dockerfile`
- `.env.production` 加 `E2B_SANDBOX_TEMPLATE=code-agent-test` → `Sandbox.create(template, opts)`。

## 4. 截图/验证相关 prompt

`src/agent/prompts.ts`：
- coder 工作流：写测试 + 前端截图自查（截图不可用就跳过，**不要自己装 Chromium**）；
- coder 段落「验证阶段（分层，系统自动执行）」；
- reviewer 审查要点：测试覆盖 + screenshot；
- evaluator：有测试时必须实际运行确认 exit 0 + screenshot。

## 5. 评测

`eval/` 目录：`run-eval.mjs`、`tasks.json`、`results.json`、`runs/`、`REPORT.md`。
见 `eval/REPORT.md`（评测报告：方法、结果、问题、证据）。
