import { initDb } from '@/db/db';
import { requireAdminPage } from '@/lib/admin-auth';
import { listMethodologyDefs } from '@/agent/platform/repo';
import MethodologyManager from './methodology-manager';

export const dynamic = 'force-dynamic';

export default async function AdminMethodologiesPage() {
  await requireAdminPage();
  await initDb();
  const methodologies = await listMethodologyDefs();
  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-lg font-semibold">方法论（Methodology）</h1>
        <p className="text-xs text-zinc-500">
          SOP / checklist / 质量规范 —— 与 Skill 不同：<strong>常驻</strong>注入绑定它的 Agent 的 prompt（不是按需 read_skill）。
        </p>
      </div>
      <MethodologyManager
        initial={methodologies.map((m) => ({
          id: m.id,
          name: m.name,
          description: m.description,
          content: m.content,
          version: m.version,
        }))}
      />
    </div>
  );
}
