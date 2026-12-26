import { tool } from 'ai';
import { z } from 'zod';
import type { Sandbox } from '@e2b/code-interpreter';
import { runNodeScript } from './run-node-script';

const inputSchema = z.object({
  query: z.string().describe('搜索关键词，例如 "Node.js fs module writeFile example"'),
  maxResults: z
    .number()
    .optional()
    .default(10)
    .describe('最大返回结果数，默认 10'),
});

/**
 * 从 Node.js 错误 stderr 中提取真正的错误信息
 */
function extractErrorMessage(stderr: string): string {
  const lines = stderr.split('\n');
  const meaningful: string[] = [];
  for (let i = lines.length - 1; i >= 0 && meaningful.length < 5; i--) {
    const line = lines[i].trim();
    if (
      !line ||
      line.startsWith('[eval]') ||
      line.startsWith('const ') ||
      line.startsWith('let ') ||
      line.startsWith('var ') ||
      line.startsWith('(async') ||
      line === 'try {' ||
      line === '} catch' ||
      line.startsWith('//') ||
      line.startsWith('at ')
    ) {
      continue;
    }
    meaningful.unshift(line);
  }
  return meaningful.join('\n') || stderr.slice(-500);
}

/**
 * 创建 web_search 工具（工厂函数）
 *
 * 2026-12 修复：之前用 `node -e ${JSON.stringify(script)}` 在 shell 双引号里 \n 不是换行 →
 * 沙箱里一直 SyntaxError。现在用 runNodeScript 写临时文件执行。
 *
 * 搜索源：Bing HTML（实测沙箱可用）优先，DDG html 兜底。
 * （DDG lite 经常返回 202 反爬挑战页。）
 */
export function createWebSearchTool(sandbox: Sandbox) {
  return tool({
    description:
      '在网页上搜索（Bing HTML / DuckDuckGo）。返回标题、URL 和摘要。用于查资料、找数据来源、了解最新信息。',
    inputSchema,
    execute: async (args) => {
      const { query, maxResults } = args;

      const script = `
const query = ${JSON.stringify(query)};
const maxResults = ${maxResults || 10};
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

function clean(s) {
  return String(s || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\\s+/g, ' ')
    .trim();
}

function decodeBingUrl(u) {
  try {
    const url = new URL(u);
    if (url.hostname.endsWith('bing.com') && url.pathname.startsWith('/ck/a')) {
      const p = url.searchParams.get('u') || '';
      if (p.startsWith('a1')) {
        const b64 = p.slice(2).replace(/-/g, '+').replace(/_/g, '/');
        const decoded = Buffer.from(b64, 'base64').toString('utf8');
        if (/^https?:/.test(decoded)) return decoded;
      }
    }
  } catch {}
  return u;
}

async function bing() {
  const res = await fetch('https://www.bing.com/search?q=' + encodeURIComponent(query) + '&setlang=zh-CN&mkt=zh-CN', {
    signal: AbortSignal.timeout(15000),
    headers: { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8' },
  });
  if (!res.ok) throw new Error('bing HTTP ' + res.status);
  const html = await res.text();
  const out = [];
  const blocks = html.split(/<li[^>]*class="[^"]*b_algo[^"]*"[^>]*>/i).slice(1);
  for (const block of blocks) {
    if (out.length >= maxResults) break;
    const a = block.match(/<h2[^>]*>[\\s\\S]*?<a[^>]*href="([^"]+)"[^>]*>([\\s\\S]*?)<\\/a>/i);
    if (!a) continue;
    const url = decodeBingUrl(a[1].replace(/&amp;/g, '&'));
    const title = clean(a[2]);
    const p = block.match(/<p[^>]*>([\\s\\S]*?)<\\/p>/i);
    const snippet = p ? clean(p[1]) : '';
    if (title && /^https?:/.test(url)) out.push({ title, url, snippet });
  }
  return out;
}

async function ddg() {
  const res = await fetch('https://html.duckduckgo.com/html/?' + new URLSearchParams({ q: query }).toString(), {
    signal: AbortSignal.timeout(15000),
    headers: { 'User-Agent': UA, 'Accept': 'text/html' },
  });
  if (!res.ok) throw new Error('ddg HTTP ' + res.status);
  const html = await res.text();
  const out = [];
  const re = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\\s\\S]*?)<\\/a>/gi;
  let m;
  while ((m = re.exec(html)) && out.length < maxResults) {
    let u = m[1].replace(/&amp;/g, '&');
    if (u.startsWith('//')) u = 'https:' + u;
    const um = u.match(/uddg=([^&]+)/);
    if (um) u = decodeURIComponent(um[1]);
    const after = html.slice(m.index, m.index + 2500);
    const sm = after.match(/class="[^"]*result__snippet[^"]*"[^>]*>([\\s\\S]*?)<\\/(?:a|div|td)>/i);
    const snippet = sm ? clean(sm[1]) : '';
    out.push({ title: clean(m[2]), url: u, snippet });
  }
  return out;
}

(async () => {
  let results = [];
  const errors = [];
  try {
    results = await bing();
  } catch (e) {
    errors.push('bing: ' + (e && e.message));
  }
  if (results.length === 0) {
    try {
      results = await ddg();
    } catch (e) {
      errors.push('ddg: ' + (e && e.message));
    }
  }
  console.log(JSON.stringify({ results, count: results.length, errors }));
})();
`.trim();

      try {
        const result = await runNodeScript(sandbox, script, 45_000);

        const raw = (result.stdout || '').trim();
        const jsonMatch = raw.match(/\{[\s\S]*\}/);
        if (!jsonMatch) {
          return {
            success: false,
            query,
            results: [],
            count: 0,
            message:
              '搜索失败：无法解析响应' +
              (result.stderr ? `（${result.stderr.slice(0, 300)}）` : ''),
          };
        }

        const parsed = JSON.parse(jsonMatch[0]);
        if (parsed.error) {
          return {
            success: false,
            query,
            results: [],
            count: 0,
            message: `搜索失败: ${parsed.error}`,
          };
        }

        console.log(`[web_search] "${query}" → ${parsed.count} 条结果`);
        return {
          success: true,
          query,
          results: parsed.results || [],
          count: parsed.count || 0,
          message:
            parsed.count > 0
              ? `搜索 "${query}" 返回 ${parsed.count} 条结果`
              : `搜索 "${query}" 未找到结果${parsed.errors?.length ? ` (${parsed.errors.join('; ')})` : ''}`,
        };
      } catch (error: any) {
        const rawStderr =
          (error as any).result?.stderr ||
          (error as any).stderr ||
          error.message ||
          '未知错误';
        const detail = extractErrorMessage(rawStderr);
        console.error(`[web_search] 失败: "${query}" — ${detail}`);
        return {
          success: false,
          query,
          results: [],
          count: 0,
          message: `搜索失败: ${detail}`,
        };
      }
    },
  });
}
