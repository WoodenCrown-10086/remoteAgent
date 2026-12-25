import type { Sandbox } from '@e2b/code-interpreter';

/**
 * 测试门禁（Test Gate）
 *
 * 在 coder 批次通过「产物文件存在」门禁之后再跑一遍真实测试：
 *   1. 自动识别沙箱里项目的技术栈（Node/vitest/jest/playwright、Python/pytest、
 *      Go、Rust、Java、PHP、Ruby 等）；
 *   2. 用对应命令执行测试，exit code !== 0 视为测试失败 → 门禁不通过 → 打回 coder；
 *   3. 没找到任何测试框架/测试文件时默认判失败（可通过 TEST_GATE_REQUIRE_TESTS=0 放宽）；
 *   4. 输出尾部会带进 gateFailures，方便主 Agent 派 coder 修复。
 *
 * 环境变量：
 *   TEST_GATE_REQUIRE_TESTS=0   没有检测到测试时不拦截（默认拦截）
 *   TEST_GATE_TIMEOUT_MS=240000 测试命令超时（默认 4 分钟）
 */

export interface TestGateResult {
  ok: boolean;
  /** 是否真的执行了测试命令 */
  ran: boolean;
  /** 没有运行测试（没检测到框架/测试文件） */
  skipped?: boolean;
  command?: string;
  exitCode?: number;
  /** 测试输出尾部（截断） */
  output?: string;
  reason?: string;
}

const TEST_TIMEOUT_MS = Number(process.env.TEST_GATE_TIMEOUT_MS) || 240_000;
const MAX_OUTPUT_LEN = 2500;
const REQUIRE_TESTS = process.env.TEST_GATE_REQUIRE_TESTS !== '0';

interface TestCandidate {
  root: string;
  kind: string;
  command: string;
}

interface ShellResult {
  out: string;
  exitCode: number;
}

async function sh(sandbox: Sandbox, cmd: string, timeoutMs = 15_000): Promise<ShellResult> {
  try {
    const r = await sandbox.commands.run(cmd, { timeoutMs });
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

function truncate(s: string, max = MAX_OUTPUT_LEN): string {
  if (s.length <= max) return s;
  const half = Math.floor(max / 2);
  return `${s.slice(0, half)}\n... (输出过长，已截断) ...\n${s.slice(-half)}`;
}

function quote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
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
    15_000,
  );
  const files = r.out
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s.startsWith('/'));
  const roots = Array.from(new Set(files.map((f) => f.replace(/\/[^/]+$/, '') || '/home/user')));
  roots.sort((a, b) => a.split('/').length - b.split('/').length);
  return roots;
}

/** 找测试文件（用于「必须存在测试」的判断，覆盖常见命名习惯） */
async function findTestFiles(sandbox: Sandbox, root: string): Promise<string[]> {
  const r = await sh(
    sandbox,
    `find ${quote(root)} -maxdepth 6 -type f \\( -name '*.test.*' -o -name '*.spec.*' -o -name 'test_*.py' -o -name '*_test.py' -o -name '*_test.go' -o -path '*/__tests__/*' -o -path '*/tests/*' -o -path '*/test/*' \\) -not -path '*/node_modules/*' -not -path '*/.git/*' 2>/dev/null | head -30`,
    15_000,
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

/**
 * 跑测试门禁。返回的 ok 直接用于 gateFailures 判定。
 */
export async function runTestGate(sandbox: Sandbox): Promise<TestGateResult> {
  const roots = await findProjectRoots(sandbox);
  let candidate: TestCandidate | null = null;

  for (const root of roots) {
    const det = await detectForRoot(sandbox, root);
    if (det.candidate) {
      candidate = det.candidate;
      break;
    }
  }

  if (!candidate) {
    const reason =
      '未检测到可运行的测试（没有测试框架依赖/测试脚本/测试文件）。' +
      '请为本次改动补充单测（vitest / jest / pytest / go test / cargo test 等）后重新提交。';
    return { ok: !REQUIRE_TESTS, ran: false, skipped: true, reason: REQUIRE_TESTS ? reason : undefined };
  }

  if (REQUIRE_TESTS) {
    const files = await findTestFiles(sandbox, candidate.root);
    if (files.length === 0) {
      return {
        ok: false,
        ran: false,
        skipped: true,
        command: candidate.command,
        reason:
          '未发现任何测试文件。请编写单测（如 *.test.ts / *.spec.ts / test_*.py / *_test.go）后再提交。',
      };
    }
  }

  try {
    const r = await sandbox.commands.run(candidate.command, {
      timeoutMs: TEST_TIMEOUT_MS,
      cwd: candidate.root,
      envs: { CI: '1', FORCE_COLOR: '0' },
    });
    const out = `${r.stdout || ''}${r.stderr || ''}`;
    const passed = r.exitCode === 0;
    return {
      ok: passed,
      ran: true,
      command: candidate.command,
      exitCode: r.exitCode,
      output: truncate(out),
      reason: passed
        ? undefined
        : `测试未通过（${candidate.kind}: ${candidate.command}，exit=${r.exitCode}）\n${truncate(out, 1500)}`,
    };
  } catch (e: any) {
    return {
      ok: false,
      ran: true,
      command: candidate.command,
      reason: `测试命令执行异常（${candidate.kind}: ${candidate.command}）: ${e?.message || e}`,
    };
  }
}
