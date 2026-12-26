import { initDb } from '@/db/db';
import { requireAdminPage } from '@/lib/admin-auth';
import { listToolDefs } from '@/agent/platform/repo';

export const dynamic = 'force-dynamic';

export default async function AdminToolsPage() {
  await requireAdminPage();
  await initDb();
  const tools = await listToolDefs();

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold">Tools</h1>
        <p className="text-xs text-zinc-500">
          ToolSpec 目录（builtin · runtime-bound）。实现代码只有一份（<code>src/agent/platform/builtin-tools.ts</code>），
          多个 Agent 绑定同一个 tool id；运行时按本次 RunContext（sandbox 等）实例化。MCP 接入下一阶段。
        </p>
      </div>

      <div className="overflow-hidden rounded-lg border bg-white">
        <table className="w-full text-xs">
          <thead className="bg-zinc-50 text-left text-zinc-500">
            <tr>
              <th className="px-2 py-1.5">id</th>
              <th className="px-2 py-1.5">description</th>
              <th className="px-2 py-1.5">capabilities</th>
              <th className="px-2 py-1.5">requires</th>
              <th className="px-2 py-1.5">status</th>
            </tr>
          </thead>
          <tbody>
            {tools.map((t) => (
              <tr key={t.id} className="border-t align-top">
                <td className="px-2 py-1.5 font-mono">{t.id}</td>
                <td className="px-2 py-1.5 text-zinc-600">{t.description}</td>
                <td className="px-2 py-1.5 text-zinc-400">{(t.capabilities || []).join(', ')}</td>
                <td className="px-2 py-1.5 text-zinc-400">{(t.requires || []).join(', ')}</td>
                <td className="px-2 py-1.5">{t.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
