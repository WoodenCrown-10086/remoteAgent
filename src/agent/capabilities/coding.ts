import { ROLE_POOL } from '../roles';
import { buildSystemPrompt } from '../prompts';
import { runTestGate } from '../test-gate';
import type { CapabilityDef } from './types';

/**
 * Coding 能力：原来那套「planner 共识 → coder → 分层验证 → reviewer → evaluator」。
 * 只是把原 route.ts 里的硬编码（coder 的产物门禁 / testGate）搬进了能力定义里。
 */
export const codingCapability: CapabilityDef = {
  id: 'coding',
  name: 'Coding Agent',
  description: '写代码、改文件、跑命令、交付 Web 应用/脚本（需要 E2B 沙箱）',
  keywords: [
    '代码', '编程', '写个', '实现', '函数', '脚本', '项目', '页面', '网站', '前端', '后端',
    '组件', '接口', 'API', 'bug', '修复', '部署', '测试', 'npm', 'react', 'next', 'vite',
  ],
  roles: ROLE_POOL,
  supportsPlan: true,
  buildPrompt: async ({ prompt, requestedSkills, mode }) =>
    buildSystemPrompt({ prompt, requestedSkills }, mode),
  gateVerify: async (report, ctx) => {
    // 真门禁：coder 必须声明产物，且声明的每个文件都必须真实存在
    // （reviewer/evaluator 的产物是结论文本、无文件清单，不受此约束）
    if (report.role === 'coder' && report.artifacts.length === 0) {
      return { ok: false, reason: 'coder 未声明任何产物文件（需调用 report_artifact）' };
    }
    for (const p of report.artifacts) {
      const fullPath = p.startsWith('/') ? p : `/home/user/${p}`;
      try {
        await ctx.sandbox.files.read(fullPath);
      } catch {
        return { ok: false, reason: `产物不存在: ${p}` };
      }
    }
    return { ok: true };
  },
  verify: async (ctx, input) => {
    const r = await runTestGate(ctx.sandbox, { ...input, prompt: ctx.prompt });
    const lv = (r.levels || [])
      .map((l) => `${l.level}:${l.ran ? (l.ok ? 'pass' : 'fail') : 'skip'}`)
      .join(',');
    console.log(
      `[verify] ok=${r.ok} ran=${r.ran} skipped=${!!r.skipped} levels=[${lv}] command=${r.command || '-'} exit=${r.exitCode ?? '-'}`,
    );
    return { ok: r.ok, reason: r.reason };
  },
};
