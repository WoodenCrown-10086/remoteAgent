import Link from 'next/link';
import { initDb } from '@/db/db';
import { requireAdminPage } from '@/lib/admin-auth';
import {
  listAgentDefs,
  listToolDefs,
  listSkillDefs,
  listMethodologyDefs,
  listRoutingDecisions,
} from '@/agent/platform/repo';

export const dynamic = 'force-dynamic';

export default async function AdminHome() {
  await requireAdminPage();
  await initDb();
  const [agents, tools, skills, methods, routes] = await Promise.all([
    listAgentDefs(),
    listToolDefs(),
    listSkillDefs(),
    listMethodologyDefs(),
    listRoutingDecisions(12),
  ]);

  const cards = [
    { href: '/admin/agents', label: 'Agents', count: agents.length, desc: 'Agent 池 · 新建/编辑/路由卡片' },
    { href: '/admin/tools', label: 'Tools', count: tools.length, desc: '工具目录 · ToolSpec（builtin）' },
    { href: '/admin/skills', label: 'Skills', count: skills.length, desc: 'SKILL.md 技能库' },
    { href: '/admin/methodologies', label: '方法论', count: methods.length, desc: 'SOP / 质量规范' },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg font-semibold">Agent Platform 控制台</h1>
        <p className="text-xs text-zinc-500">
          调度内核 = Router（规则 → embedding → LLM 分类）· Agent Registry · ToolSpec + Executor · Skills / 方法论。
          这里的修改<strong>下个请求生效</strong>，不用发版。
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {cards.map((c) => (
          <Link
            key={c.href}
            href={c.href}
            className="block rounded-lg border bg-white p-3 hover:border-zinc-400"
          >
            <div className="flex items-baseline justify-between">
              <span className="text-sm font-medium">{c.label}</span>
              <span className="text-2xl font-semibold">{c.count}</span>
            </div>
            <p className="mt-1 text-[11px] text-zinc-500">{c.desc}</p>
          </Link>
        ))}
      </div>

      <div>
        <h2 className="mb-2 text-sm font-semibold">最近的路由决策</h2>
        <div className="overflow-hidden rounded-lg border bg-white">
          <table className="w-full text-xs">
            <thead className="bg-zinc-50 text-left text-zinc-500">
              <tr>
                <th className="px-2 py-1.5">时间</th>
                <th className="px-2 py-1.5">method</th>
                <th className="px-2 py-1.5">→ agent</th>
                <th className="px-2 py-1.5">conf</th>
                <th className="px-2 py-1.5">prompt</th>
                <th className="px-2 py-1.5">reason</th>
              </tr>
            </thead>
            <tbody>
              {routes.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-2 py-3 text-center text-zinc-400">
                    暂无路由记录
                  </td>
                </tr>
              )}
              {routes.map((r) => (
                <tr key={r.id} className="border-t">
                  <td className="px-2 py-1 text-zinc-400">{r.createdAt?.slice(5, 19)?.replace('T', ' ')}</td>
                  <td className="px-2 py-1">{r.method}</td>
                  <td className="px-2 py-1 font-medium">{r.agentSlug}</td>
                  <td className="px-2 py-1">{r.confidence ?? '-'}</td>
                  <td className="max-w-[220px] truncate px-2 py-1 text-zinc-500">{r.prompt}</td>
                  <td className="max-w-[180px] truncate px-2 py-1 text-zinc-400">{r.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
