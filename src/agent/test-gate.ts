import type { Sandbox } from '@e2b/code-interpreter';

/**
 * 分层验证（Verification）—— 取代原来「一上来就跑全部测试」的单层 test gate。
 *
 * 设计借鉴 CI 测试金字塔 / Aider 的 auto-lint 思路：
 *   L0 static : TypeScript 类型检查（有 tsconfig 且本地有 tsc 时）—— 便宜，必跑
 *   L1 unit   : vitest / jest / pytest / go test / cargo test … —— 有测试文件才跑
 *   L2 health : 检测沙箱里在监听的端口 → HTTP 健康检查（curl/fetch）—— 起过服务才跑
 *   L3 e2e    : playwright test —— 只在「UI 相关」且检测到 playwright 测试时才跑
 *
 * 原则：
 *   - fail-fast：任一已跑层级失败 → 整体 fail（主 Agent 收到 gateFailures 后派 coder 修）
 *   - 按需：没有测试文件不判失败（默认），只在显式 REQUIRE_TESTS 时要求必须有测试
 *   - e2e 最贵 → 默认不跑，只有 artifacts/任务描述显示是前端 UI 才跑
 *
 * 环境变量：
 *   TEST_GATE_REQUIRE_TESTS=1   要求必须存在并运行测试（默认 0 = 没有测试就跳过，不判失败）
 *   TEST_GATE_TIMEOUT_MS=240000 单个命令超时（默认 4 分钟）
 */

export interface VerifyLevelResult {
  level: 'static' | 'unit' | 'health' | 'e2e';
  label: string;
  ran: boolean;
  ok: boolean;
  skipped?: boolean;
  command?: string;
  detail?: string;
}

export interface TestGateResult {
  ok: boolean;
  ran: boolean;
  skipped?: boolean;
  command?: string;
  exitCode?: number;
  output?: string;
  reason?: string;
  levels?: VerifyLevelResult[];
}

export interface VerifyOptions {
  /** coder 声明的产物文件（用于判断是否 UI 相关） */
  artifacts?: string[];
  /** coder 的任务文本（辅助判断） */
  tasks?: string[];
  /** 原始用户 prompt（辅助判断） */
  prompt?: string;
}

const TEST_TIMEOUT_MS = Number(process.env.TEST_GATE_TIMEOUT_MS) || 240_000;
const MAX_OUTPUT_LEN = 2000;
/** 默认不强制测试：没有测试就不跑 unit，只做能做的静态/健康检查；设为 1 恢复强制 */
const REQUIRE_TESTS = process.env.TEST_GATE_REQUIRE_TESTS === '1';

interface TestCandidate {
  root: string;
  kind: string;
  command: string;
}

interface ShellResult {
  out: string;
  exitCode: number;
}

function truncate(s: string, max = MAX_OUTPUT_LEN): string {
  if (s.length <= max) return s;
  const half = Math.floor(max / 2);
  return `${s.slice(0, half)}\n... (输出过长，已截断) ...\n${s.slice(-half)}`;
}

function quote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

async function sh(
  sandbox: Sandbox,
  cmd: string,
  opts: { cwd?: string; timeoutMs?: number; envs?: Record<string, string> } = {},
): Promise<ShellResult> {
  try {
    const r = await sandbox.commands.run(cmd, {
      timeoutMs: opts.timeoutMs ?? 15_000,
      ...(opts.cwd ? { cwd: opts.cwd } : {}),
      ...(opts.envs ? { envs: opts.envs } : {}),
    });
    return {
      out: `${r.stdout || ''}${r.stderr || ''}`,
      exitCode: typeof r.exitCode === 'number' ? r.exitCode : 0,
    };
  } catch (e: any) {
    return { out: String(e?.message || e), exitCode: -1 };
  }
}

async function readText(sandbox: Sandbox, p: string): Promise<string | null> {
  try {
    const content = await sandbox.files.read(p, { format: 'text' });
    return typeof content === 'string' ? content : null;
  } catch {
    return null;
  }
}

async function pathExists(sandbox: Sandbox, p: string): Promise<boolean> {
  const r = await sh(sandbox, `test -e ${quote(p)} && echo YES || echo NO`, { timeoutMs: 5000 });
  return r.out.includes('YES');
}

const ROOT_MARKERS = [
  'package.json',
  'pyproject.toml',
  'pytest.ini',
  'setup.cfg',
  'setup.py',
  'requirements.txt',
  'go.mod',
  'Cargo.toml',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'composer.json',
  'phpunit.xml',
  'phpunit.xml.dist',
  'Gemfile',
];

/** 在 /home/user 下找项目根目录（含常见项目标记文件的目录），按浅层优先排序 */
async function findProjectRoots(sandbox: Sandbox): Promise<string[]> {
  const expr = ROOT_MARKERS.map((m) => `-name '${m}'`).join(' -o ');
  const r = await sh(
    sandbox,
    `find /home/user -maxdepth 3 \\( ${expr} \\) -not -path '*/node_modules/*' -not -path '*/.git/*' 2>/dev/null | head -40`,
    { timeoutMs: 15_000 },
  );
  const files = r.out
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s.startsWith('/'));
  const roots = Array.from(new Set(files.map((f) => f.replace(/\/[^/]+$/, '') || '/home/user')));
  roots.sort((a, b) => a.split('/').length - b.split('/').length);
  return roots;
}

/** 找测试文件（用于「是否要跑测试」的判断，覆盖常见命名习惯） */
async function findTestFiles(sandbox: Sandbox, root: string): Promise<string[]> {
  const r = await sh(
    sandbox,
    `find ${quote(root)} -maxdepth 6 -type f \\( -name '*.test.*' -o -name '*.spec.*' -o -name 'test_*.py' -o -name '*_test.py' -o -name '*_test.go' -o -path '*/__tests__/*' -o -path '*/tests/*' -o -path '*/test/*' \\) -not -path '*/node_modules/*' -not -path '*/.git/*' 2>/dev/null | head -30`,
    { timeoutMs: 15_000 },
  );
  return r.out
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** 针对单个项目根目录，识别测试框架 / 生成测试命令 */
async function detectForRoot(
  sandbox: Sandbox,
  root: string,
): Promise<{ candidate: TestCandidate | null; hadProject: boolean }> {
  // ── Node / TypeScript ──
  const pkgRaw = await readText(sandbox, `${root}/package.json`);
  if (pkgRaw) {
    try {
      const pkg = JSON.parse(pkgRaw) as Record<string, any>;
      const deps: Record<string, string> = {
        ...(pkg.dependencies || {}),
        ...(pkg.devDependencies || {}),
      };
      const has = (n: string) => Object.prototype.hasOwnProperty.call(deps, n);
      const testScript = typeof pkg.scripts?.test === 'string' ? pkg.scripts.test.trim() : '';
      const realTestScript = testScript.length > 0 && !/no test specified/i.test(testScript);

      if (has('vitest')) {
        return { candidate: { root, kind: 'vitest', command: 'npx --no-install vitest run' }, hadProject: true };
      }
      if (has('jest')) {
        return { candidate: { root, kind: 'jest', command: 'npx --no-install jest --ci --colors=false' }, hadProject: true };
      }
      if (has('@playwright/test') || has('playwright')) {
        return { candidate: { root, kind: 'playwright', command: 'npx --no-install playwright test' }, hadProject: true };
      }
      if (realTestScript) {
        return { candidate: { root, kind: 'npm-test', command: 'npm test' }, hadProject: true };
      }
      if (has('mocha')) {
        return { candidate: { root, kind: 'mocha', command: 'npx --no-install mocha' }, hadProject: true };
      }

      // Node 内置测试 runner（node --test）
      const files = await findTestFiles(sandbox, root);
      if (files.some((f) => /\.(test|spec)\.(mjs|cjs|js|ts)$/.test(f))) {
        return { candidate: { root, kind: 'node-test', command: 'node --test' }, hadProject: true };
      }
      return { candidate: null, hadProject: true };
    } catch {
      return { candidate: null, hadProject: true };
    }
  }

  // ── Python ──
  let isPython = false;
  for (const m of ['pyproject.toml', 'pytest.ini', 'setup.cfg', 'setup.py', 'requirements.txt']) {
    if (await readText(sandbox, `${root}/${m}`)) {
      isPython = true;
      break;
    }
  }
  if (!isPython) {
    const files = await findTestFiles(sandbox, root);
    if (files.some((f) => /\.py$/.test(f) && /(^|\/)test_|_test\.py$/.test(f))) isPython = true;
  }
  if (isPython) {
    return {
      candidate: { root, kind: 'pytest', command: 'python3 -m pytest -q -p no:cacheprovider' },
      hadProject: true,
    };
  }

  // ── Go ──
  if (await readText(sandbox, `${root}/go.mod`)) {
    return { candidate: { root, kind: 'go', command: 'go test ./...' }, hadProject: true };
  }

  // ── Rust ──
  if (await readText(sandbox, `${root}/Cargo.toml`)) {
    return { candidate: { root, kind: 'cargo', command: 'cargo test --quiet' }, hadProject: true };
  }

  // ── Java ──
  if (await readText(sandbox, `${root}/pom.xml`)) {
    return { candidate: { root, kind: 'maven', command: 'mvn -q -DskipTests=false test' }, hadProject: true };
  }
  if (
    (await readText(sandbox, `${root}/build.gradle`)) ||
    (await readText(sandbox, `${root}/build.gradle.kts`))
  ) {
    return { candidate: { root, kind: 'gradle', command: './gradlew test --console=plain' }, hadProject: true };
  }

  // ── PHP ──
  if (
    (await readText(sandbox, `${root}/phpunit.xml`)) ||
    (await readText(sandbox, `${root}/phpunit.xml.dist`))
  ) {
    return { candidate: { root, kind: 'phpunit', command: './vendor/bin/phpunit' }, hadProject: true };
  }

  // ── Ruby ──
  if (await readText(sandbox, `${root}/Gemfile`)) {
    return { candidate: { root, kind: 'rspec', command: 'bundle exec rspec' }, hadProject: true };
  }

  return { candidate: null, hadProject: false };
}

/** 是否与「前端 UI」相关（决定要不要跑 playwright e2e） */
function isUiRelated(opts: VerifyOptions): boolean {
  const artifacts = opts.artifacts || [];
  if (artifacts.some((a) => /\.(tsx|jsx|vue|svelte|html|css|scss|less)$/i.test(a))) return true;
  const text = `${opts.prompt || ''} ${(opts.tasks || []).join(' ')}`;
  return /(页面|前端|界面|\bUI\b|网页|组件|样式|react|next\.?js|vite|vue|svelte|html|css)/i.test(text);
}

/** L2 健康检查：扫描沙箱里监听的 TCP 端口，逐一对 127.0.0.1 发 HTTP 请求 */
async function healthCheck(sandbox: Sandbox): Promise<{
  ran: boolean;
  ok: boolean;
  detail?: string;
}> {
  const portsRes = await sh(
    sandbox,
    "ss -tlnH 2>/dev/null | awk '{print $4}' | sed 's/.*://' | sort -n -u | tr '\\n' ' '",
    { timeoutMs: 8000 },
  );
  const ports = Array.from(
    new Set(
      portsRes.out
        .split(/[\s,]+/)
        .map((s) => parseInt(s, 10))
        .filter((p) => Number.isInteger(p) && p > 0 && p <= 65535),
    ),
  );
  if (ports.length === 0) return { ran: false, ok: true };

  // 用 node 的 fetch 逐个探活（不依赖 curl）
  const script = `const ports=${JSON.stringify(ports.slice(0, 12))};(async()=>{for(const p of ports){try{const r=await fetch('http://127.0.0.1:'+p+'/',{signal:AbortSignal.timeout(2500)});console.log(p+':'+r.status)}catch(e){console.log(p+':0')}}})();`;
  const r = await sh(sandbox, `node -e ${quote(script)}`, { timeoutMs: 30_000 });
  const lines = r.out
    .split('\n')
    .map((s) => s.trim())
    .filter((l) => /^\d+:\d+$/.test(l));

  const healthy: string[] = [];
  for (const l of lines) {
    const [p, s] = l.split(':');
    const code = parseInt(s, 10);
    if (code >= 100 && code < 500) healthy.push(`${p} → HTTP ${code}`);
  }
  if (healthy.length > 0) return { ran: true, ok: true, detail: healthy.join('; ') };
  return { ran: true, ok: false, detail: `监听了端口但都无 HTTP 响应：${ports.slice(0, 12).join(', ')}` };
}

/**
 * 跑分层验证。
 */
export async function runTestGate(
  sandbox: Sandbox,
  opts: VerifyOptions = {},
): Promise<TestGateResult> {
  const levels: VerifyLevelResult[] = [];
  const roots = await findProjectRoots(sandbox);

  let candidate: TestCandidate | null = null;
  for (const root of roots) {
    const det = await detectForRoot(sandbox, root);
    if (det.candidate) {
      candidate = det.candidate;
      break;
    }
  }
  const projectRoot = candidate?.root || roots[0] || '/home/user';
  const uiRelated = isUiRelated(opts);

  const failMsg = (
    level: VerifyLevelResult,
    reason: string,
    command?: string,
    exitCode?: number,
    output?: string,
  ): TestGateResult => {
    levels.push(level);
    return { ok: false, ran: true, command, exitCode, output, reason, levels };
  };

  // ── L0 静态类型检查（有 tsconfig + 本地 tsc 才跑）──
  if (await pathExists(sandbox, `${projectRoot}/tsconfig.json`)) {
    const tscBin = `${projectRoot}/node_modules/.bin/tsc`;
    if (await pathExists(sandbox, tscBin)) {
      const r = await sh(sandbox, 'npx --no-install tsc --noEmit', {
        cwd: projectRoot,
        timeoutMs: 120_000,
      });
      if (r.exitCode !== 0) {
        return failMsg(
          {
            level: 'static',
            label: '静态类型检查 (tsc --noEmit)',
            ran: true,
            ok: false,
            command: 'tsc --noEmit',
            detail: truncate(r.out, 800),
          },
          `静态类型检查未通过（tsc --noEmit, exit=${r.exitCode}）\n${truncate(r.out, 800)}`,
          'tsc --noEmit',
          r.exitCode,
          truncate(r.out),
        );
      }
      levels.push({
        level: 'static',
        label: '静态类型检查 (tsc --noEmit)',
        ran: true,
        ok: true,
        command: 'tsc --noEmit',
      });
    } else {
      levels.push({
        level: 'static',
        label: '静态类型检查 (tsc --noEmit)',
        ran: false,
        ok: true,
        skipped: true,
        detail: '本地没有安装 typescript（node_modules/.bin/tsc 不存在），跳过',
      });
    }
  }

  // ── L1 单测（有测试文件才跑）──
  if (candidate && candidate.kind !== 'playwright') {
    const testFiles = await findTestFiles(sandbox, candidate.root);
    if (testFiles.length === 0) {
      levels.push({
        level: 'unit',
        label: `单测 (${candidate.kind})`,
        ran: false,
        ok: true,
        skipped: true,
        command: candidate.command,
        detail: '未发现测试文件，跳过单测',
      });
    } else {
      const r = await sh(sandbox, candidate.command, {
        cwd: candidate.root,
        timeoutMs: TEST_TIMEOUT_MS,
        envs: { CI: '1', FORCE_COLOR: '0' },
      });
      if (r.exitCode !== 0) {
        return failMsg(
          {
            level: 'unit',
            label: `单测 (${candidate.kind})`,
            ran: true,
            ok: false,
            command: candidate.command,
            detail: truncate(r.out, 800),
          },
          `单测未通过（${candidate.kind}: ${candidate.command}，exit=${r.exitCode}）\n${truncate(r.out, 1200)}`,
          candidate.command,
          r.exitCode,
          truncate(r.out),
        );
      }
      levels.push({
        level: 'unit',
        label: `单测 (${candidate.kind})`,
        ran: true,
        ok: true,
        command: candidate.command,
      });
    }
  }

  // ── L2 健康检查（有在监听的服务端口才跑）──
  {
    const h = await healthCheck(sandbox);
    if (h.ran) {
      if (!h.ok) {
        return failMsg(
          {
            level: 'health',
            label: 'HTTP 健康检查',
            ran: true,
            ok: false,
            detail: h.detail,
          },
          `HTTP 健康检查未通过：${h.detail || '无响应'}`,
        );
      }
      levels.push({
        level: 'health',
        label: 'HTTP 健康检查',
        ran: true,
        ok: true,
        detail: h.detail,
      });
    }
  }

  // ── L3 e2e（只在 UI 相关 + playwright 测试时跑；最贵，默认不跑）──
  if (candidate && candidate.kind === 'playwright') {
    const testFiles = await findTestFiles(sandbox, candidate.root);
    if (!uiRelated) {
      levels.push({
        level: 'e2e',
        label: 'E2E (playwright)',
        ran: false,
        ok: true,
        skipped: true,
        command: candidate.command,
        detail: '非 UI 相关任务，跳过 e2e（playwright）',
      });
    } else if (testFiles.length === 0) {
      levels.push({
        level: 'e2e',
        label: 'E2E (playwright)',
        ran: false,
        ok: true,
        skipped: true,
        command: candidate.command,
        detail: '没有 playwright 测试文件，跳过 e2e',
      });
    } else {
      const r = await sh(sandbox, candidate.command, {
        cwd: candidate.root,
        timeoutMs: TEST_TIMEOUT_MS,
        envs: { CI: '1', FORCE_COLOR: '0' },
      });
      if (r.exitCode !== 0) {
        return failMsg(
          {
            level: 'e2e',
            label: 'E2E (playwright)',
            ran: true,
            ok: false,
            command: candidate.command,
            detail: truncate(r.out, 800),
          },
          `E2E 未通过（playwright: ${candidate.command}，exit=${r.exitCode}）\n${truncate(r.out, 1200)}`,
          candidate.command,
          r.exitCode,
          truncate(r.out),
        );
      }
      levels.push({
        level: 'e2e',
        label: 'E2E (playwright)',
        ran: true,
        ok: true,
        command: candidate.command,
      });
    }
  }

  const ranLevels = levels.filter((l) => l.ran);

  // 强制模式：必须真的跑了 unit/e2e 测试
  if (REQUIRE_TESTS && !ranLevels.some((l) => l.level === 'unit' || l.level === 'e2e')) {
    return {
      ok: false,
      ran: false,
      skipped: true,
      levels,
      reason:
        'TEST_GATE_REQUIRE_TESTS=1：未检测到可运行的测试（需要测试文件 + 测试框架）。请补充测试后重新提交。',
    };
  }

  if (ranLevels.length === 0) {
    // 什么都不需要验证（比如只是启动服务）：默认放行（不判失败）
    return {
      ok: true,
      ran: false,
      skipped: true,
      levels,
      reason: undefined,
    };
  }

  return {
    ok: true,
    ran: true,
    levels,
    command: ranLevels[0]?.command,
    output: undefined,
  };
}
