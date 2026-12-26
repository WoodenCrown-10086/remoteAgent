import { initDb } from '@/db/db';
import { adminUnauthorized, isAdminRequest } from '@/lib/admin-auth';
import { createSkillDef, listSkillDefs } from '@/agent/platform/repo';
import { SKILL_NAME_RE } from '@/agent/platform/admin-validation';
import { invalidateSkillCache } from '@/agent/skills';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  if (!isAdminRequest(req)) return adminUnauthorized();
  await initDb();
  const skills = await listSkillDefs();
  return Response.json({ skills });
}

export async function POST(req: Request) {
  if (!isAdminRequest(req)) return adminUnauthorized();
  await initDb();
  const body = await req.json().catch(() => ({}));
  const name = String(body.name || '').trim();
  if (!name) return Response.json({ error: 'name 必填' }, { status: 400 });
  if (!SKILL_NAME_RE.test(name)) {
    return Response.json(
      { error: 'skill name 用字母/数字/-/_（如 report-style），供 read_skill 调用' },
      { status: 400 },
    );
  }
  const all = await listSkillDefs();
  if (all.some((s) => s.name === name)) {
    return Response.json({ error: `同名 skill 已存在: ${name}` }, { status: 409 });
  }
  const skill = await createSkillDef({
    name,
    description: String(body.description ?? ''),
    body: String(body.body ?? ''),
    triggers: String(body.triggers ?? ''),
  });
  invalidateSkillCache();
  console.log(`[admin] 新建 skill: ${name}`);
  return Response.json({ skill });
}
