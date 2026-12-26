import { listToolDefs, listSkillDefs, listMethodologyDefs } from './repo';
import type { AgentConfig } from './types';

export function toStringArray(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean);
  if (typeof v === 'string') {
    return v
      .split(/[\n,，]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

export async function validateAgentRefs(cfg: AgentConfig): Promise<string | null> {
  if (cfg.tools?.length) {
    const tools = await listToolDefs();
    const ids = new Set(tools.map((t) => t.id));
    const bad = cfg.tools.filter((t) => !ids.has(t));
    if (bad.length) return `未知 tool: ${bad.join(', ')}`;
  }
  if (cfg.skills?.length) {
    const skills = await listSkillDefs();
    const names = new Set(skills.map((s) => s.name));
    const bad = cfg.skills.filter((s) => !names.has(s));
    if (bad.length) return `未知 skill: ${bad.join(', ')}`;
  }
  if (cfg.methodologies?.length) {
    const ms = await listMethodologyDefs();
    const ids = new Set(ms.map((m) => m.id));
    const bad = cfg.methodologies.filter((m) => !ids.has(m));
    if (bad.length) return `未知 methodology: ${bad.join(', ')}`;
  }
  return null;
}

export function slugError(slug: string): string | null {
  if (!/^[a-z0-9][a-z0-9-]{1,48}$/.test(slug)) {
    return 'slug 只能用小写字母/数字/短横线，长度 2~49（如 report-designer）';
  }
  return null;
}

export const SKILL_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{1,48}$/;
