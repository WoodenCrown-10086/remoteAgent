import type { Sandbox } from '@e2b/code-interpreter';
import {
  BASE_SYSTEM_PROMPT,
  PLANNER_AGENT_PROMPT,
  REVIEW_AGENT_PROMPT,
  EVALUATOR_AGENT_PROMPT,
} from './prompts';
import { createReadSkillTool, createAllSandboxTools } from './tools';

/**
 * 角色名的类型已泛化为 string —— 角色由「能力（capability）」定义，
 * 不再写死为 coding 的 planner/coder/reviewer/evaluator。
 * 见 src/agent/capabilities.ts（能力注册表 / 路由）。
 */
export type AgentRoleName = string;

export interface AgentRole {
  role: AgentRoleName;
  systemPrompt: string;
  /** 工具工厂：'all' = 全部沙箱工具 + read_skill */
  tools: 'all' | Array<() => any>;
  sandboxAccess: 'read' | 'write' | 'none';
  maxSteps: number;
  parallelLimit?: number;
  /** 阶段 key（前端 PHASE_LABEL 用；不设就用 role 名） */
  phase?: string;
  /** 这个角色完成后是否触发「验证」阶段（如 coding 的 coder → 分层验证） */
  verifyAfter?: boolean;
  /** 是否注入 report_artifact 工具（声明产物文件路径，供门禁校验） */
  declaresArtifacts?: boolean;
  /** 可选：该角色使用的模型 id（不设则走模型路由 resolveModelId） */
  model?: string;
}

/** 构建角色的工具集（共享沙箱实例） */
export function buildRoleTools(role: AgentRole, sandbox: Sandbox): Record<string, any> {
  if (role.tools === 'all') {
    return { ...createAllSandboxTools(sandbox), read_skill: createReadSkillTool() };
  }
  const tools: Record<string, any> = {};
  for (const factory of role.tools) {
    const t = factory();
    if (t && t.name) tools[t.name] = t;
  }
  return tools;
}

export const ROLE_POOL: Record<string, AgentRole> = {
  planner: {
    role: 'planner',
    phase: 'planning',
    systemPrompt: PLANNER_AGENT_PROMPT,
    tools: [createReadSkillTool],
    sandboxAccess: 'read',
    maxSteps: 15,
    parallelLimit: 3, // 首次规划并行派发 3 个 planner 独立出方案
  },
  coder: {
    role: 'coder',
    phase: 'coding',
    systemPrompt: BASE_SYSTEM_PROMPT,
    tools: 'all',
    sandboxAccess: 'write',
    maxSteps: 50,
    parallelLimit: 3,
    verifyAfter: true,
    declaresArtifacts: true,
  },
  reviewer: {
    role: 'reviewer',
    phase: 'reviewing',
    systemPrompt: REVIEW_AGENT_PROMPT,
    tools: 'all', // 简化：复用全部工具，权限由 prompt 约束只读
    sandboxAccess: 'read',
    maxSteps: 20,
    parallelLimit: 3,
  },
  evaluator: {
    role: 'evaluator',
    phase: 'evaluating',
    systemPrompt: EVALUATOR_AGENT_PROMPT,
    tools: 'all',
    sandboxAccess: 'write',
    maxSteps: 25,
    parallelLimit: 1, // 准出门禁串行
  },
};
