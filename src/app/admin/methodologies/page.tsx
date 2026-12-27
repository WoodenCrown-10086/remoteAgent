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
    <div className="v-admin-page">
      <header className="v-admin-head">
        <div className="v-admin-head-copy">
          <div className="v-eyebrow">KNOWLEDGE / METHODOLOGIES</div>
          <h1><span className="v-latin">Methodologies</span> <em>方法论</em></h1>
          <p className="v-admin-lede">
            SOP / checklist / 质量规范 —— 与 Skill 不同：<strong>常驻</strong>注入绑定它的 Agent 的 prompt
            （不是按需 <code>read_skill</code>）。把最重要的判断准则放在这里，保持短而明确。
          </p>
        </div>
        <div className="v-admin-head-side">
          <span className="v-admin-meta">{methodologies.length} 条准则 · 常驻注入</span>
          <span className="v-admin-meta v-mono">ALWAYS IN CONTEXT</span>
        </div>
      </header>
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
