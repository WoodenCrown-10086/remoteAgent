# 测试门禁 · 截图审查 · 测试模板

本次新增的 3 个能力（针对 Agent 的「质量闭环」）：

## 1. 测试门禁（Test Gate）

**什么时候跑**：主 Agent `dispatch` coder 批次后，`gateVerify`（产物文件存在）通过，且本批报告全部 `passed` 时，
`Orchestrator.runGate` 调一次 `testGate()`；测试失败 → `gateFailures` 里多一条 → 主 Agent 会重新派 coder 修复。

**代码**：

- `src/agent/test-gate.ts` — 自动识别技术栈 + 执行测试
- `src/agent/orchestrator.ts` — `OrchestratorOpts.testGate`，在 `runGate` 里调用
- `src/app/api/hello/route.ts` — 把 `runTestGate(sandbox)` 接进 `testGate`

**自动识别顺序**（看 `/home/user` 下的项目根，按浅层优先）：

| 技术栈 | 判定 | 命令 |
|---|---|---|
| Node | deps 含 `vitest` | `npx --no-install vitest run` |
| Node | deps 含 `jest` | `npx --no-install jest --ci --colors=false` |
| Node | deps 含 `@playwright/test` / `playwright` | `npx --no-install playwright test` |
| Node | `scripts.test` 不是 "no test specified" | `npm test` |
| Node | deps 含 `mocha` | `npx --no-install mocha` |
| Node | 有 `*.test.*` / `*.spec.*` 但没框架 | `node --test` |
| Python | pyproject/pytest.ini/setup.cfg/requirements 或 test_*.py | `python3 -m pytest -q -p no:cacheprovider` |
| Go | `go.mod` | `go test ./...` |
| Rust | `Cargo.toml` | `cargo test --quiet` |
| Java | `pom.xml` / `build.gradle(.kts)` | `mvn -q -DskipTests=false test` / `./gradlew test` |
| PHP | `phpunit.xml(.dist)` | `./vendor/bin/phpunit` |
| Ruby | `Gemfile` | `bundle exec rspec` |

**要求测试存在**：会先 `find` 测试文件（`*.test.*` / `*.spec.*` / `test_*.py` / `*_test.go` 等）。
没有测试文件 → 门禁直接失败（提示补单测）。

**环境变量**：

| 变量 | 默认 | 说明 |
|---|---|---|
| `TEST_GATE_REQUIRE_TESTS` | 1（开） | 设 `0` 表示「没检测到测试就不拦截」 |
| `TEST_GATE_TIMEOUT_MS` | 240000 | 测试命令超时 |

**提示词**（`src/agent/prompts.ts`）已同步：
- coder：工作流新增「写测试」「前端截图自查」，并新增「测试与截图（门禁会重跑测试）」段落；
- reviewer：审查要点加「测试覆盖」+ 可用 screenshot；
- evaluator：检查项加「必须实际运行测试命令，确认 exit 0」+ screenshot。

## 2. `screenshot` 工具（截图 + 前端展示）

- 新工具 `screenshot`（`src/agent/tools/screenshot.ts`），注册在 `createAllSandboxTools`。
- 入参：`url`（或 `port`，会自动 `sandbox.getHost(port)`）、`path`、`fullPage`、`width`、`height`、`waitMs`。
- 实现：在沙箱里用 Playwright headless chromium 的 CLI：
  `playwright screenshot --viewport-size=1280,800 --wait-for-timeout=1500 --timeout=30000 --no-sandbox [--full-page] <url> <path>`
- 沙箱没装 playwright 时会自动 `npm i -g playwright` + `playwright install chromium --with-deps`（首次较慢；建议用测试模板预装）。
- 返回 `{ success, imagePath, sandboxId, url, width, height, bytes, message }`。
- 前端：`tool-call-card.tsx` 支持 `imageUrl`（展开时显示 `<img>`），`agent-app.tsx` 的
  `toToolCardProps` 对 `screenshot` 结果拼出
  `/api/sandbox?action=image&sandboxId=...&path=...`。
- 新增 `/api/sandbox?action=image`：把沙箱里的图片以原始字节返回（`sandbox.files.read(..., {format:'bytes'})`）。

## 3. 测试环境模板（E2B）

- `e2b-template/e2b.Dockerfile`：`node:22-bookworm-slim` + typescript/tsx/pnpm + vitest/jest/
  @playwright/test/playwright + Chromium（`PLAYWRIGHT_BROWSERS_PATH=/ms-playwright`）+ pytest + golang-go。
- `e2b-template/README.md`：构建方式。
- `src/app/api/hello/route.ts`：读到 `E2B_SANDBOX_TEMPLATE`（如 `code-agent-test`）就
  `Sandbox.create(template, opts)`，否则用默认模板。

```bash
npm install -g @e2b/cli
export E2B_API_KEY=e2b_xxx
cd code-agent
e2b template create code-agent-test -d e2b-template/e2b.Dockerfile
# 然后 .env.production 加：
# E2B_SANDBOX_TEMPLATE=code-agent-test
```

## 部署清单

1. 上传新增/修改的源码（见下面清单），`npm run build` → 重启。
2. （可选但推荐）构建 E2B 模板，并在 `.env.production` 加 `E2B_SANDBOX_TEMPLATE`。
3. 默认 `TEST_GATE_REQUIRE_TESTS=1`：如果暂时不想强制测试，设 `TEST_GATE_REQUIRE_TESTS=0`。
