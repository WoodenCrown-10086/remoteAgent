import type { CapabilityDef } from './types';
import { codingCapability } from './coding';
import { dataReportCapability } from './data-report';

export type { CapabilityDef, CapabilityContext, ArtifactInput, AgentMode } from './types';

/**
 * 能力注册表 —— 新增能力只需要：
 *   1. 新建一个 `XxxCapability: CapabilityDef`（roles / buildPrompt / 可选 tools+verify）
 *   2. 在这里 push 进 REGISTRY
 * 不需要改 orchestrator / route / 前端。
 */
const REGISTRY: CapabilityDef[] = [codingCapability, dataReportCapability];

export function listCapabilities() {
  return REGISTRY.map((c) => ({ id: c.id, name: c.name, description: c.description }));
}

export function getCapability(id: string): CapabilityDef | undefined {
  return REGISTRY.find((c) => c.id === id);
}

/**
 * 能力路由：决定本次用户请求用哪个能力（用户/前端不需要感知）。
 *  - 显式传了 capability 参数 → 直接用（API 调试 / 未来 UI 可传）；
 *  - 否则按关键词打分：coding 分数作为基线，其它能力必须严格更高才胜出（默认 coding，保持向后兼容）。
 */
export function resolveCapability(prompt: string, requestedId?: string): CapabilityDef {
  if (requestedId) {
    const found = REGISTRY.find((c) => c.id === requestedId);
    if (found) return found;
    console.warn(`[capability] 未知 capability "${requestedId}"，回退自动路由`);
  }

  const text = (prompt || '').toLowerCase();
  const score = (cap: CapabilityDef) =>
    cap.keywords.reduce((n, k) => n + (text.includes(k.toLowerCase()) ? 1 : 0), 0);

  let best = codingCapability;
  let bestScore = score(codingCapability);
  for (const cap of REGISTRY) {
    if (cap === codingCapability) continue;
    const s = score(cap);
    if (s > bestScore) {
      best = cap;
      bestScore = s;
    }
  }
  return best;
}
