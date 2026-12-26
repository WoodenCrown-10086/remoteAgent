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
    <div>
      <h1 className="mb-3 text-lg font-semibold">新建 Agent</h1>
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
