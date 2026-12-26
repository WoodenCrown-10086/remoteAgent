/**
 * 模型路由（Model Router）
 *
 * 把「用哪个模型」从调用点抽离出来，按「能力 + 角色」解析。
 * 前端/用户完全不感知模型切换：同一个会话里不同角色可以用不同模型。
 *
 * 优先级（从高到低）：
 *   1. 角色定义里的 model 字段（代码显式指定）
 *   2. AGENT_MODEL_<CAPABILITY>_<ROLE>   e.g. AGENT_MODEL_CODING_CODER
 *   3. AGENT_MODEL_<ROLE>                e.g. AGENT_MODEL_DATA_ANALYST
 *   4. AGENT_MODEL_<CAPABILITY>          e.g. AGENT_MODEL_DATA_REPORT
 *   5. AGENT_MODEL                       全局默认
 *   6. 兜底：deepseek-v4-flash（项目原本的默认模型）
 */

export const FALLBACK_MODEL_ID = 'deepseek-v4-flash';

function normKey(s?: string): string {
  return (s || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_');
}

export function resolveModelId(ctx: {
  capabilityId?: string;
  role?: string;
  explicit?: string;
}): string {
  if (ctx.explicit && ctx.explicit.trim()) return ctx.explicit.trim();

  const cap = normKey(ctx.capabilityId);
  const role = normKey(ctx.role);
  const keys: string[] = [];
  if (cap && role) keys.push(`AGENT_MODEL_${cap}_${role}`);
  if (role) keys.push(`AGENT_MODEL_${role}`);
  if (cap) keys.push(`AGENT_MODEL_${cap}`);
  keys.push('AGENT_MODEL');

  for (const k of keys) {
    const v = process.env[k];
    if (v && v.trim()) return v.trim();
  }
  return FALLBACK_MODEL_ID;
}

/** 当前能力下每个角色的模型路由表（调试/文档用） */
export function describeModelRouting(capabilityId: string, roles: string[]): Record<string, string> {
  const out: Record<string, string> = { main: resolveModelId({ capabilityId, role: 'main' }) };
  for (const r of roles) out[r] = resolveModelId({ capabilityId, role: r });
  return out;
}
