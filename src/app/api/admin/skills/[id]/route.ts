import { initDb } from '@/db/db';
import { adminUnauthorized, isAdminRequest } from '@/lib/admin-auth';
import {
  deleteSkillDef,
  getSkillDef,
  listSkillDefs,
  updateSkillDef,
} from '@/agent/platform/repo';
import { SKILL_NAME_RE } from '@/agent/platform/admin-validation';
import { invalidateSkillCache } from '@/agent/skills';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

export async function PUT(req: Request, ctx: Ctx) {
  if (!isAdminRequest(req)) return adminUnauthorized();
  await initDb();
  const { id } = await ctx.params;
  const existing = await getSkillDef(id);
  if (!existing) return Response.json({ error: 'skill 不存在' }, { status: 404 });

  const body = await req.json().catch(() => ({}));
  const patch: Partial<{ name: string; description: string; body: string; triggers: string }> = {};
  if (body.name !== undefined) {
    const name = String(body.name).trim();
    if (!SKILL_NAME_RE.test(name)) {
      return Response.json({ error: 'skill name 用字母/数字/-/_' }, { status: 400 });
    }
    if (name !== existing.name) {
      const all = await listSkillDefs();
      if (all.some((s) => s.name === name && s.id !== id)) {
        return Response.json({ error: `同名 skill 已存在: ${name}` }, { status: 409 });
      }
    }
    patch.name = name;
  }
  if (body.description !== undefined) patch.description = String(body.description);
  if (body.body !== undefined) patch.body = String(body.body);
  if (body.triggers !== undefined) patch.triggers = String(body.triggers);

  const skill = await updateSkillDef(id, patch);
  invalidateSkillCache();
  return Response.json({ skill });
}

export async function DELETE(req: Request, ctx: Ctx) {
  if (!isAdminRequest(req)) return adminUnauthorized();
  await initDb();
  const { id } = await ctx.params;
  const ok = await deleteSkillDef(id);
  if (!ok) return Response.json({ error: 'skill 不存在' }, { status: 404 });
  invalidateSkillCache();
  return Response.json({ ok: true });
}
