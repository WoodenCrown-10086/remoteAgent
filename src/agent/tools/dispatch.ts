import { tool } from 'ai';
import { z } from 'zod';
import type { AgentRoleName } from '@/agent/roles';

export interface DispatchBatchResult {
  reports: Array<{
    taskId: string;
    role: string;
    status: string;
    summary: string;
    /** 子 Agent 完整报告（截断 4000 字），主 Agent 汇总最终答复用 */
    report?: string;
    artifacts?: string[];
    gatePassed?: boolean;
    gateReason?: string;
  }>;
  gatePassed: boolean;
  gateFailures: string[];
}

export interface DispatchInput {
  role: AgentRoleName;
  tasks: Array<{ id?: string; task: string }>;
  dependsOn?: string[];
}

export interface DispatchToolOptions {
  /** 当前能力注册的角色名（决定 dispatch 的 role 枚举） */
  roles: string[];
}

/**
 * 主 Agent 的派发工具：批量注册同角色子任务、并行调度、同步等待全部完成 + 门禁。
 * dispatchFn = orchestrator.dispatchBatch。
 * 返回聚合报告 + gateFailures（未放行原因，供主 Agent 决策打回）。
 *
 * roles 由「能力（capability）」传入，不同能力的角色集合不同（coding: planner/coder/...；
 * data-report: data-analyst / data-reviewer ...）。
 */
export function createDispatchTool(
  dispatchFn: (input: DispatchInput) => Promise<DispatchBatchResult>,
  options?: DispatchToolOptions,
) {
  const roleNames = options?.roles?.length
    ? options.roles
    : ['planner', 'coder', 'reviewer', 'evaluator'];
  return tool({
    description:
      '批量并行派发子任务给指定角色的子 Agent 执行（同步等待全部完成）。' +
      '同一角色的多个任务会并行执行（受并行度限制）。' +
      `可用角色：${roleNames.join(' / ')}（具体分工看你的 system prompt）。` +
      '返回聚合报告 + 门禁结果（gateFailures 为未放行原因）。dependsOn 声明这些任务共同依赖的任务 id。',
    inputSchema: z.object({
      role: z.enum(roleNames as [string, ...string[]]),
      tasks: z
        .array(
          z.object({
            task: z
              .string()
              .describe('子任务详细描述（自包含，子 Agent 看不到其他上下文）'),
            taskId: z
              .string()
              .optional()
              .describe('任务 id（便于后续依赖引用），默认自动生成'),
          }),
        )
        .describe('并行派发的任务列表（同一角色，各自独立执行）'),
      dependsOn: z
        .array(z.string())
        .optional()
        .describe('这些任务共同依赖的任务 id 列表'),
    }),
    execute: async ({ role, tasks, dependsOn = [] }) => {
      try {
        const result = await dispatchFn({ role, tasks, dependsOn });
        // 只回传结构化精简结果给主 Agent（status/summary/门禁），
        // 不把子 Agent 的完整 report 全文暴露给主 Agent——主 Agent 只分发，不做实质决策。
        return {
          ok: true,
          role,
          gatePassed: result.gatePassed,
          gateFailures: result.gateFailures,
          reports: result.reports.map((r) => ({
            taskId: r.taskId,
            role: r.role,
            status: r.status,
            summary: r.summary,
            // 完整 report 也让主 Agent 看到（截 4000 字），否则最终总结会缺「访问地址」等关键信息
            report: (r.report || '').slice(0, 4000),
            artifacts: r.artifacts ?? [],
            gatePassed: r.gatePassed,
            gateReason: r.gateReason,
          })),
        };
      } catch (e: any) {
        return { ok: false, role, error: e.message || '派发失败' };
      }
    },
  });
}
