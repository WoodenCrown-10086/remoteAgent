import { notFound } from 'next/navigation';
import { initDb } from '@/db/db';
import { requireAdminPage } from '@/lib/admin-auth';
import {
  getAgentDef,
  listToolDefs,
  listSkillDefs,
  listMethodologyDefs,
} from '@/agent/platform/repo';
import AgentForm from '../agent-form';

export const dynamic = 'force-dynamic';

export default async function AdminEditAgentPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireAdminPage();
  await initDb();
  const { id } = await params;
  const agent = await getAgentDef(id);
  if (!agent) notFound();

  const [tools, skills, methodologies] = await Promise.all([
    listToolDefs(),
    listSkillDefs(),
    listMethodologyDefs(),
  ]);

  return (
    <div className="v-admin-page">
      <header className="v-admin-head">
        <div className="v-admin-head-copy">
          <div className="v-eyebrow">REGISTRY / EDIT AGENT</div>
          <h1>编辑 <em>Agent</em></h1>
          <p className="v-admin-lede">
            调整这个角色的职责、路由方式与能力边界。保存后，下一个任务会使用新的配置。
          </p>
        </div>
        <div className="v-admin-head-side">
          <span className="v-admin-meta" title={agent.id}>
            {agent.slug} · v{agent.version} · {agent.id.slice(0, 8)}
          </span>
        </div>
      </header>
      <AgentForm
        mode="edit"
        initial={{
          id: agent.id,
          slug: agent.slug,
          name: agent.name,
          description: agent.description,
          status: agent.status,
          version: agent.version,
          config: agent.config,
        }}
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
