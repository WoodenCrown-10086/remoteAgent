import { initDb } from '@/db/db';
import { requireAdminPage } from '@/lib/admin-auth';
import { listSkillDefs } from '@/agent/platform/repo';
import SkillsManager from './skills-manager';

export const dynamic = 'force-dynamic';

export default async function AdminSkillsPage() {
  await requireAdminPage();
  await initDb();
  const skills = await listSkillDefs();
  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-lg font-semibold">Skills</h1>
        <p className="text-xs text-zinc-500">
          SKILL.md 技能库。Agent 注册时绑定 skills 列表 → 只把清单（name/description）放进 prompt，
          模型需要时用 <code>read_skill</code> 加载全文（渐进披露）。
        </p>
      </div>
      <SkillsManager
        initial={skills.map((s) => ({
          id: s.id,
          name: s.name,
          description: s.description,
          body: s.body,
          triggers: s.triggers,
          version: s.version,
        }))}
      />
    </div>
  );
}
