import type { Sandbox } from '@e2b/code-interpreter';
import { loadSkills, formatSkillList } from '@/agent/skills';
import { resolveModelId } from '@/agent/model-router';
import { listMethodologyDefs } from './repo';
import { buildPromptAgentTools } from './builtin-tools';
import type { AgentDef } from './types';

export interface PromptAgentRuntimeCtx {
  sandbox: Sandbox;
  publishArtifact: (input: any) => Promise<{ id: string; kind: string; title: string }>;
}

export interface PromptAgentRuntime {
  systemPrompt: string;
  tools: Record<string, any>;
  modelId: string;
}

/**
 * 普通 Prompt Agent（admin 新建的 Agent）的运行时构建：
 *   systemPrompt = persona(systemPrompt) + 绑定的方法论（常驻） + 绑定的 skill 清单（渐进披露）
 *   tools       = 绑定的 tool ids → 用本次 RunContext 实例化（ToolSpec + Executor 运行时绑定）
 *   modelId     = config.model 或模型路由
 */
export async function buildPromptAgentRuntime(
  agent: AgentDef,
  ctx: PromptAgentRuntimeCtx,
): Promise<PromptAgentRuntime> {
  const cfg = agent.config || {};
  let prompt = (cfg.systemPrompt || `你是「${agent.name}」。${agent.description || ''}`).trim();

  // 方法论：常驻注入
  if (cfg.methodologies?.length) {
    const all = await listMethodologyDefs();
    const picked = all.filter(
      (m) => cfg.methodologies!.includes(m.id) || cfg.methodologies!.includes(m.name),
    );
    if (picked.length > 0) {
      prompt +=
        `\n\n## 方法论（必须遵守）\n` +
        picked.map((m) => `### ${m.name}\n${m.content}`).join('\n\n');
    }
  }

  // Skills：只给清单，模型需要时 read_skill 读全文（progressive disclosure）
  if (cfg.skills?.length) {
    const allSkills = await loadSkills();
    const picked = allSkills.filter((s) => cfg.skills!.includes(s.name));
    if (picked.length > 0) {
      prompt +=
        `\n\n## 可用 Skills\n${formatSkillList(picked)}\n\n` +
        `使用规则：需要某个 skill 的详细规范时，调用 read_skill 工具加载它。`;
    }
  }

  const tools = buildPromptAgentTools(cfg.tools ?? [], ctx);
  const modelId = cfg.model || resolveModelId({ capabilityId: agent.slug, role: 'main' });

  return { systemPrompt: prompt, tools, modelId };
}
