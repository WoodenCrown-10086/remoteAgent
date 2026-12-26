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
    <div>
      <h1 className="mb-1 text-lg font-semibold">编辑 Agent</h1>
      <p className="mb-3 font-mono text-xs text-zinc-400">
        {agent.slug} · v{agent.version} · {agent.id}
      </p>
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
