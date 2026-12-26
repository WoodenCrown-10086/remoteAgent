import Link from 'next/link';
import { initDb } from '@/db/db';
import { requireAdminPage } from '@/lib/admin-auth';
import { listAgentDefs } from '@/agent/platform/repo';

export const dynamic = 'force-dynamic';

export default async function AdminAgentsPage() {
  await requireAdminPage();
  await initDb();
  const agents = await listAgentDefs();

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold">Agents</h1>
          <p className="text-xs text-zinc-500">
            Agent Registry — Router 会从 status=active 的 Agent 里选入口。新建后无需发版，下个请求生效。
          </p>
        </div>
        <Link
          href="/admin/agents/new"
          className="rounded bg-zinc-900 px-3 py-1.5 text-xs text-white"
        >
          + 新建 Agent
        </Link>
      </div>

      <div className="space-y-2">
        {agents.length === 0 && <p className="text-sm text-zinc-400">还没有 Agent。</p>}
        {agents.map((a) => (
          <Link
            key={a.id}
            href={`/admin/agents/${a.id}`}
            className="block rounded-lg border bg-white p-3 hover:border-zinc-400"
          >
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium">{a.name}</span>
              <span className="font-mono text-[11px] text-zinc-400">{a.slug}</span>
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] ${
                  a.status === 'active'
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-zinc-100 text-zinc-500'
                }`}
              >
                {a.status}
              </span>
              {a.config.engine ? (
                <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] text-blue-600">
                  engine: {a.config.engine}
                </span>
              ) : (
                <span className="rounded bg-violet-50 px-1.5 py-0.5 text-[10px] text-violet-600">
                  prompt-agent
                </span>
              )}
              <span className="text-[10px] text-zinc-400">v{a.version}</span>
            </div>
            <p className="mt-1 text-xs text-zinc-500">{a.description}</p>
            <div className="mt-1 text-[10px] text-zinc-400">
              keywords: {(a.config.keywords || []).join(' / ') || '—'}
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
