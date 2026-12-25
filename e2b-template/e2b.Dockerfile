# E2B 测试增强模板 for code-agent（remoteAgent）
#
# 让 Agent 的沙箱自带常用测试工具链，不必每次 npm install / 下载浏览器：
#   - Node 22 + npm / pnpm + typescript / tsx
#   - vitest / jest / @playwright/test / playwright（含 Chromium + 系统依赖）
#   - pytest / pytest-cov
#   - Go (go test)
#
# 构建（在项目根目录；需 @e2b/cli 且配置 E2B_API_KEY）：
#   e2b template create code-agent-test -d e2b-template/e2b.Dockerfile
#
# 构建好后在 .env.production 里加：
#   E2B_SANDBOX_TEMPLATE=code-agent-test
#
# 说明：本项目只用 E2B 的 commands / files / getHost 等基础能力，不用 runCode，
# 所以用 node:22-bookworm-slim 作基础镜像即可（E2B 官方 Playwright 示例也推荐 node 镜像）。
FROM node:22-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl wget git unzip \
    python3 python3-pip python3-venv \
    build-essential pkg-config \
    ripgrep \
    golang-go \
  && rm -rf /var/lib/apt/lists/*

# Node 测试 / 构建工具（全局预装）
RUN npm install -g --no-audit --no-fund \
    typescript tsx pnpm \
    vitest jest @playwright/test playwright \
  && npm cache clean --force

# Playwright Chromium + 其系统依赖
RUN playwright install chromium --with-deps \
  && chmod -R 777 /ms-playwright

# Python 测试工具
RUN pip3 install --no-cache-dir --break-system-packages pytest pytest-cov

WORKDIR /home/user
