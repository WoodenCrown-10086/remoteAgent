/** Agent 平台（v2 MVP）核心类型 */

/** Agent 版本的 config JSON（admin 可编辑） */
export interface AgentConfig {
  /** 内置引擎 id（coding / data-report）：沿用原 capability 的团队流程 */
  engine?: string;
  /** 普通 Prompt Agent 的 system prompt */
  systemPrompt?: string;
  /** 模型 id；不设走 resolveModelId */
  model?: string;
  /** 绑定的 tool_defs.id 列表 */
  tools?: string[];
  /** 绑定的 skill_defs.name 列表 */
  skills?: string[];
  /** 绑定的 methodology_defs.id 列表 */
  methodologies?: string[];
  /** 路由：规则层关键词 */
  keywords?: string[];
  /** 路由：示例问题（embedding / LLM 分类用） */
  examples?: string[];
  /** 路由：能力标签 */
  capabilities?: string[];
  limits?: { maxSteps?: number };
}

export interface AgentDef {
  id: string;
  slug: string;
  name: string;
  description: string;
  status: string; // active | disabled
  version: number;
  config: AgentConfig;
  createdAt: string;
  updatedAt: string;
}

export type RouteMethod = 'explicit' | 'rule' | 'embedding' | 'llm' | 'fallback';

export interface RouteDecision {
  agent: AgentDef;
  method: RouteMethod;
  confidence?: number;
  reason?: string;
  candidates?: Array<{ slug: string; score?: number }>;
  /** embedding 层失败时的原因（降级到 LLM 分类） */
  embeddingError?: string;
}

export interface BuiltinToolDef {
  id: string;
  name: string;
  description: string;
  capabilities: string[];
  requires: string[];
}
