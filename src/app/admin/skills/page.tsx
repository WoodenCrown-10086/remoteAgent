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
    <div className="v-admin-page">
      <header className="v-admin-head">
        <div className="v-admin-head-copy">
          <div className="v-eyebrow">KNOWLEDGE / SKILLS</div>
          <h1><span className="v-latin">Skills</span> <em>书架</em></h1>
          <p className="v-admin-lede">
            SKILL.md 技能库。Agent 注册时绑定 skills 列表 → 只把清单（name / description）放进 prompt，
            模型需要时用 <code>read_skill</code> 加载全文（渐进披露）。
          </p>
        </div>
        <div className="v-admin-head-side">
          <span className="v-admin-meta">{skills.length} 份规范 · 按需读取</span>
          <span className="v-admin-meta v-mono">PROGRESSIVE DISCLOSURE</span>
        </div>
      </header>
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
