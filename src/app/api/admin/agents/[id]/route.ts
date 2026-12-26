import { initDb } from '@/db/db';
import { adminUnauthorized, isAdminRequest } from '@/lib/admin-auth';
import {
  deleteAgentDef,
  getAgentDef,
  listAgentDefs,
  updateAgentDef,
} from '@/agent/platform/repo';
import { slugError, toStringArray, validateAgentRefs } from '@/agent/platform/admin-validation';
import type { AgentConfig } from '@/agent/platform/types';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  if (!isAdminRequest(req)) return adminUnauthorized();
  await initDb();
  const { id } = await ctx.params;
  const agent = await getAgentDef(id);
  if (!agent) return Response.json({ error: 'Agent 不存在' }, { status: 404 });
  return Response.json({ agent });
}

export async function PUT(req: Request, ctx: Ctx) {
  if (!isAdminRequest(req)) return adminUnauthorized();
  await initDb();
  const { id } = await ctx.params;
  const existing = await getAgentDef(id);
  if (!existing) return Response.json({ error: 'Agent 不存在' }, { status: 404 });

  const body = await req.json().catch(() => ({}));
  const patch: Partial<{
    slug: string;
    name: string;
    description: string;
    status: string;
    config: AgentConfig;
  }> = {};

  if (body.slug !== undefined && String(body.slug).trim() !== existing.slug) {
    const slug = String(body.slug).trim();
    const err = slugError(slug);
    if (err) return Response.json({ error: err }, { status: 400 });
    const all = await listAgentDefs();
    if (all.some((a) => a.slug === slug && a.id !== id)) {
      return Response.json({ error: `slug 已存在: ${slug}` }, { status: 409 });
    }
    patch.slug = slug;
  }
  if (body.name !== undefined) {
    const name = String(body.name).trim();
    if (!name) return Response.json({ error: 'name 不能为空' }, { status: 400 });
    patch.name = name;
  }
  if (body.description !== undefined) patch.description = String(body.description);
  if (body.status !== undefined) {
    patch.status = body.status === 'disabled' ? 'disabled' : 'active';
  }

  const nextConfig: AgentConfig = { ...existing.config };
  if (body.systemPrompt !== undefined) nextConfig.systemPrompt = String(body.systemPrompt);
  if (body.keywords !== undefined) nextConfig.keywords = toStringArray(body.keywords);
  if (body.examples !== undefined) nextConfig.examples = toStringArray(body.examples);
  if (body.tools !== undefined) nextConfig.tools = toStringArray(body.tools);
  if (body.skills !== undefined) nextConfig.skills = toStringArray(body.skills);
  if (body.methodologies !== undefined) nextConfig.methodologies = toStringArray(body.methodologies);
  if (body.model !== undefined) {
    if (body.model) nextConfig.model = String(body.model);
    else delete nextConfig.model;
  }
  if (body.maxSteps !== undefined) {
    const n = Number(body.maxSteps);
    if (Number.isFinite(n) && n > 0) nextConfig.limits = { ...(nextConfig.limits || {}), maxSteps: n };
    else if (nextConfig.limits) delete nextConfig.limits.maxSteps;
  }

  const refErr = await validateAgentRefs(nextConfig);
  if (refErr) return Response.json({ error: refErr }, { status: 400 });
  patch.config = nextConfig;

  const agent = await updateAgentDef(id, patch);
  console.log(`[admin] 更新 Agent: ${id} → version ${agent?.version}`);
  return Response.json({ agent });
}

export async function DELETE(req: Request, ctx: Ctx) {
  if (!isAdminRequest(req)) return adminUnauthorized();
  await initDb();
  const { id } = await ctx.params;
  const ok = await deleteAgentDef(id);
  if (!ok) return Response.json({ error: 'Agent 不存在' }, { status: 404 });
  return Response.json({ ok: true });
}
