import type { Sandbox } from '@e2b/code-interpreter';
import type { AgentRole } from '../roles';

/** 执行模式（与前端 header 的 快速 / 完整 对应） */
export type AgentMode = 'fast' | 'full';

/** 结构化交付物（前端 ArtifactView 按 kind 渲染） */
export interface ArtifactInput {
  kind: string; // table | form | markdown | links | kv | ...
  title: string;
  description?: string;
  payload: Record<string, unknown>;
}

/** 能力运行时上下文：由 route 构造，传给 capability 的 prompt / tools / verify */
export interface CapabilityContext {
  sandbox: Sandbox;
  sessionId: string;
  prompt: string;
  mode: AgentMode;
  apiKey?: string;
  /** 往 SSE 发事件（artifact 等） */
  emit: (data: Record<string, unknown>) => void;
  /** 发布结构化交付物：落库 + SSE 广播 artifact 事件 */
  publishArtifact: (input: ArtifactInput) => Promise<{ id: string; kind: string; title: string }>;
  /** 本次任务已发布的交付物（verify 阶段检查用；数组引用在本次任务内持续增长） */
  publishedThisRun: ArtifactInput[];
}

/**
 * 能力（Capability）定义。
 *
 * 一个能力 = 一组角色（roles）+ 主 Agent 的调度 prompt + 可选验证/门禁。
 * 新增能力只需实现本接口并在 capabilities/index.ts 注册，不需要改 orchestrator。
 */
export interface CapabilityDef {
  id: string;
  name: string;
  description: string;
  /** 路由关键词（0 分起算，命中加分） */
  keywords: string[];
  /** 这个能力注册哪些角色（dispatch 的 role 枚举来自这里） */
  roles: Record<string, AgentRole>;
  /** 是否注入 plan 工具（3-planner 共识；仅 full 模式） */
  supportsPlan?: boolean;
  /** 「验证」阶段发什么 phase 名（默认 testing） */
  verifyPhase?: string;
  /** 主 Agent 的 system prompt（按 fast/full 模式分别构建） */
  buildPrompt: (args: {
    prompt: string;
    requestedSkills?: string[];
    mode: AgentMode;
  }) => Promise<string>;
  /** 能力专属工具（按角色追加，如 publish_artifact） */
  extraRoleTools?: (role: AgentRole, ctx: CapabilityContext) => Record<string, any>;
  /** 门禁：校验子 Agent 声明的产物 */
  gateVerify?: (
    report: { role: string; artifacts: string[] },
    ctx: CapabilityContext,
  ) => Promise<{ ok: boolean; reason?: string }>;
  /** 验证阶段（角色 verifyAfter=true 时、门禁通过后调用） */
  verify?: (
    ctx: CapabilityContext,
    input: { artifacts: string[]; tasks: string[] },
  ) => Promise<{ ok: boolean; reason?: string }>;
}
