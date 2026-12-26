import type { Sandbox } from '@e2b/code-interpreter';

let counter = 0;

/**
 * 在沙箱里执行一段 Node 脚本（先写临时文件，再 `node /tmp/xxx.js`）。
 *
 * 历史 bug：之前用 `node -e ${JSON.stringify(script)}` —— JSON.stringify 生成的换行是
 * 字面量 `\n`，放进 shell 双引号里不会还原成真实换行，Node 会报
 * `SyntaxError: Invalid or unexpected token`（web_search / web_fetch 因此在沙箱里一直失败）。
 */
export async function runNodeScript(
  sandbox: Sandbox,
  script: string,
  timeoutMs: number = 30_000,
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const path = `/tmp/agent-node-${Date.now()}-${++counter}.js`;
  await sandbox.files.write(path, script);
  try {
    const r = await sandbox.commands.run(`node ${path}`, { timeoutMs });
    return {
      stdout: r.stdout || '',
      stderr: r.stderr || '',
      exitCode: typeof r.exitCode === 'number' ? r.exitCode : 0,
    };
  } finally {
    try {
      await sandbox.commands.run(`rm -f ${path}`, { timeoutMs: 5000 });
    } catch {
      /* 清理失败忽略 */
    }
  }
}
