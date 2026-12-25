import { tool } from 'ai';
import { z } from 'zod';
import type { Sandbox } from '@e2b/code-interpreter';

const inputSchema = z.object({
  url: z.string().optional().describe('要截图的完整 URL；不传则用 port 拼出 e2b 公网地址'),
  port: z.number().int().min(1).max(65535).optional().describe('沙箱内服务端口（传了会自动用 sandbox.getHost(port)）'),
  path: z.string().optional().describe('保存路径（相对 /home/user），默认 screenshots/screenshot-<时间>.png'),
  fullPage: z.boolean().optional().describe('是否整页截图，默认 false（只截视口）'),
  width: z.number().int().min(320).max(4000).optional().describe('视口宽度，默认 1280'),
  height: z.number().int().min(240).max(4000).optional().describe('视口高度，默认 800'),
  waitMs: z.number().int().min(0).max(30000).optional().describe('截图前等待毫秒数，默认 1500（等页面渲染）'),
});

function quote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

async function detectPlaywright(sandbox: Sandbox): Promise<'global' | 'local' | 'none'> {
  try {
    const r = await sandbox.commands.run(
      'if command -v playwright >/dev/null 2>&1; then echo GLOBAL; elif npx --no-install playwright --version >/dev/null 2>&1; then echo LOCAL; else echo NONE; fi',
      { timeoutMs: 20_000 },
    );
    const out = `${r.stdout || ''}${r.stderr || ''}`;
    if (out.includes('GLOBAL')) return 'global';
    if (out.includes('LOCAL')) return 'local';
    return 'none';
  } catch {
    return 'none';
  }
}

async function installPlaywright(sandbox: Sandbox): Promise<string | null> {
  try {
    const inst = await sandbox.commands.run('npm i -g playwright --no-audit --no-fund', {
      timeoutMs: 240_000,
    });
    if (inst.exitCode !== 0) {
      return `npm 安装 playwright 失败: ${`${inst.stderr || ''}${inst.stdout || ''}`.slice(-400)}`;
    }
    const b = await sandbox.commands.run('playwright install chromium --with-deps', {
      timeoutMs: 300_000,
    });
    if (b.exitCode !== 0) {
      const b2 = await sandbox.commands.run('playwright install chromium', { timeoutMs: 300_000 });
      if (b2.exitCode !== 0) {
        return `playwright 安装 chromium 失败: ${`${b2.stderr || ''}${b2.stdout || ''}`.slice(-400)}`;
      }
    }
    return null;
  } catch (e: any) {
    return `安装 playwright 异常: ${e?.message || e}`;
  }
}

/**
 * 对沙箱里运行中的页面截图（Playwright headless chromium）。
 *
 * 保存到 /home/user/screenshots/... → 返回 imagePath（相对 /home/user）+ sandboxId，
 * 前端工具卡片会用 /api/sandbox?action=image 把它渲染出来供用户/审查查看。
 */
export function createScreenshotTool(sandbox: Sandbox) {
  return tool({
    description:
      '对沙箱里运行中的页面截图（Playwright headless）。传 url 或 port 之一（传 port 会自动用 sandbox.getHost(port) 拼公网地址）。' +
      '截图保存到沙箱 screenshots/ 目录并返回 imagePath，前端会展示图片。' +
      '用于前端自查：确认页面能打开、布局和内容正常。需要先启动 Web 服务。',
    inputSchema,
    execute: async (args) => {
      const {
        url,
        port,
        path: rawPath,
        fullPage = false,
        width = 1280,
        height = 800,
        waitMs = 1500,
      } = args;

      if (!url && !port) {
        return { success: false, message: '需要提供 url 或 port 之一' };
      }
      let target = url;
      if (!target) {
        try {
          target = sandbox.getHost(port as number);
        } catch (e: any) {
          return { success: false, message: `生成公网地址失败: ${e?.message || e}` };
        }
      }

      const rel = rawPath || `screenshots/screenshot-${Date.now()}.png`;
      const fullPath = rel.startsWith('/') ? rel : `/home/user/${rel}`;
      const dir = fullPath.replace(/\/[^/]+$/, '');

      // 建目录
      try {
        await sandbox.commands.run(`mkdir -p ${quote(dir)}`, { timeoutMs: 5_000 });
      } catch {
        /* ignore */
      }

      const buildArgs = (withNoSandbox: boolean) => {
        const list = [
          '--viewport-size=' + width + ',' + height,
          '--wait-for-timeout=' + waitMs,
          '--timeout=30000',
          ...(withNoSandbox ? ['--no-sandbox'] : []),
          ...(fullPage ? ['--full-page'] : []),
          target as string,
          fullPath,
        ];
        return list.map(quote).join(' ');
      };

      const runShot = async (kind: 'global' | 'local', withNoSandbox: boolean) => {
        const prefix =
          kind === 'global' ? 'playwright screenshot' : 'npx --no-install playwright screenshot';
        return sandbox.commands.run(`${prefix} ${buildArgs(withNoSandbox)}`, {
          timeoutMs: 120_000,
        });
      };

      let kind = await detectPlaywright(sandbox);
      if (kind === 'none') {
        const err = await installPlaywright(sandbox);
        if (err) return { success: false, message: err };
        const after = await detectPlaywright(sandbox);
        kind = after === 'none' ? 'global' : after;
      }

      let res;
      try {
        res = await runShot(kind as 'global' | 'local', true);
        if (res.exitCode !== 0) {
          const out = `${res.stderr || ''}${res.stdout || ''}`;
          // 老版本 playwright CLI 可能没有 --no-sandbox
          if (/unknown option/i.test(out) && /no-sandbox/i.test(out)) {
            res = await runShot(kind as 'global' | 'local', false);
          }
        }
      } catch (e: any) {
        return { success: false, message: `截图命令异常: ${e?.message || e}` };
      }

      if (res.exitCode !== 0) {
        const out = `${res.stderr || ''}${res.stdout || ''}`.trim().slice(-500);
        return { success: false, message: `截图失败（exit=${res.exitCode}）: ${out || '(无输出)'}` };
      }

      // 确认文件大小
      let bytes = 0;
      try {
        const st = await sandbox.commands.run(`stat -c %s ${quote(fullPath)} 2>/dev/null || echo 0`, {
          timeoutMs: 5_000,
        });
        bytes = parseInt((st.stdout || '0').trim(), 10) || 0;
      } catch {
        /* ignore */
      }

      return {
        success: true,
        url: target,
        imagePath: rel,
        sandboxId: sandbox.sandboxId,
        width,
        height,
        fullPage,
        bytes,
        message: `已截图 ${target}（${width}x${height}）→ ${rel}（${bytes} 字节）`,
      };
    },
  });
}
