# E2B 测试增强模板

默认的 E2B 沙箱只有基础运行环境，没有预装 vitest / playwright / pytest 这些测试工具。
本目录提供一个自定义模板（Dockerfile），预装常用测试工具链：

| 工具 | 用途 |
|---|---|
| Node 22 + npm / pnpm / typescript / tsx | 前端 / Node 项目 |
| vitest / jest | 单测（前端 / 后端 Node） |
| @playwright/test / playwright + Chromium | 前端 e2e + `screenshot` 工具（截图） |
| pytest / pytest-cov | Python 后端测试 |
| golang-go | `go test` |

## 构建

```bash
# 1) 安装 E2B CLI（本机 / 有 E2B_API_KEY 的机器）
npm install -g @e2b/cli

# 2) 设置 API Key
export E2B_API_KEY=e2b_xxx

# 3) 在项目根目录（code-agent/）执行，构建模板
e2b template create code-agent-test -d e2b-template/e2b.Dockerfile
```

> 老版本 CLI：`e2b template init` 然后 `e2b template build --name code-agent-test`。

构建成功后，在服务器 `.env.production` 里加一行，重启即可：

```bash
E2B_SANDBOX_TEMPLATE=code-agent-test
```

不设置 `E2B_SANDBOX_TEMPLATE` 时，仍用 E2B 默认模板（`screenshot` 工具会在需要时自动
`npm i -g playwright` + 安装 Chromium，首次较慢）。

## 说明

- 模板基于 `node:22-bookworm-slim`。本项目只用 E2B 的 `commands` / `files` / `getHost`
  等基础能力，**不用 `runCode`**，所以不需要 code-interpreter 基础镜像。
- Playwright 浏览器装在 `/ms-playwright`（`ENV PLAYWRIGHT_BROWSERS_PATH`），并被
  `chmod 777`，无论沙箱以什么用户运行都能用。
- 首次构建耗时几分钟；之后新建沙箱几乎瞬时带上这些工具。

## 相关代码

- `src/app/api/hello/route.ts`：读 `E2B_SANDBOX_TEMPLATE`，`Sandbox.create(template, opts)`。
- `src/agent/tools/screenshot.ts`：`screenshot` 工具（Playwright 截图）。
- `src/agent/test-gate.ts`：测试门禁（自动识别技术栈并跑测试）。
