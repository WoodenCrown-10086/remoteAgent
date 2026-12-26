import { initDb } from '@/db/db';
import { adminUnauthorized, isAdminRequest } from '@/lib/admin-auth';
import { createAgentDef, listAgentDefs } from '@/agent/platform/repo';
import { slugError, toStringArray, validateAgentRefs } from '@/agent/platform/admin-validation';
import type { AgentConfig } from '@/agent/platform/types';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  if (!isAdminRequest(req)) return adminUnauthorized();
  await initDb();
  const agents = await listAgentDefs();
  return Response.json({ agents });
}

export async function POST(req: Request) {
  if (!isAdminRequest(req)) return adminUnauthorized();
  await initDb();
  const body = await req.json().catch(() => ({}));
  const slug = String(body.slug || '').trim();
  const name = String(body.name || '').trim();
  if (!slug || !name) return Response.json({ error: 'slug 和 name 必填' }, { status: 400 });
  const sErr = slugError(slug);
  if (sErr) return Response.json({ error: sErr }, { status: 400 });

  const all = await listAgentDefs();
  if (all.some((a) => a.slug === slug)) {
    return Response.json({ error: `slug 已存在: ${slug}` }, { status: 409 });
  }

  const config: AgentConfig = {
    systemPrompt: String(body.systemPrompt ?? ''),
    keywords: toStringArray(body.keywords),
    examples: toStringArray(body.examples),
    tools: toStringArray(body.tools),
    skills: toStringArray(body.skills),
    methodologies: toStringArray(body.methodologies),
  };
  if (body.model) config.model = String(body.model);
  const maxSteps = Number(body.maxSteps);
  if (Number.isFinite(maxSteps) && maxSteps > 0) config.limits = { maxSteps };

  const refErr = await validateAgentRefs(config);
  if (refErr) return Response.json({ error: refErr }, { status: 400 });

  const agent = await createAgentDef({
    slug,
    name,
    description: String(body.description ?? ''),
    status: body.status === 'disabled' ? 'disabled' : 'active',
    config,
  });
  console.log(`[admin] 新建 Agent: ${slug} (${agent.id})`);
  return Response.json({ agent });
}
