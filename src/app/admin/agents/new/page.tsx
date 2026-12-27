import { initDb } from '@/db/db';
import { requireAdminPage } from '@/lib/admin-auth';
import { listToolDefs, listSkillDefs, listMethodologyDefs } from '@/agent/platform/repo';
import AgentForm from '../agent-form';

export const dynamic = 'force-dynamic';

export default async function AdminNewAgentPage() {
  await requireAdminPage();
  await initDb();
  const [tools, skills, methodologies] = await Promise.all([
    listToolDefs(),
    listSkillDefs(),
    listMethodologyDefs(),
  ]);
  return (
    <div className="v-admin-page">
      <header className="v-admin-head">
        <div className="v-admin-head-copy">
          <div className="v-eyebrow">REGISTRY / NEW AGENT</div>
          <h1>新建 <em>Agent</em></h1>
          <p className="v-admin-lede">
            定义它的职责、路由方式，以及它能调用的工具与知识。先让角色足够具体，再逐步补齐能力。
          </p>
        </div>
        <div className="v-admin-head-side">
          <span className="v-admin-meta">尚未保存 · 草稿</span>
        </div>
      </header>
      <AgentForm
        mode="new"
        tools={tools.map((t) => ({ id: t.id, description: t.description, requires: t.requires }))}
        skills={skills.map((s) => ({ name: s.name, description: s.description }))}
        methodologies={methodologies.map((m) => ({
          id: m.id,
          name: m.name,
          description: m.description,
        }))}
      />
    </div>
  );
}
