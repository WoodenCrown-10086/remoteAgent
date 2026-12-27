import Link from 'next/link';
import { ArrowUpRight, Layers } from 'lucide-react';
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

function methodTone(method: string): string {
  const m = method.toLowerCase();
  if (m.includes('keyword') || m.includes('rule')) return 'is-rule';
  if (m.includes('embed')) return 'is-embedding';
  if (m.includes('llm')) return 'is-llm';
  return 'is-other';
}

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
    { href: '/admin/agents', label: 'Agents', count: agents.length, desc: 'Agent 池 · 新建 / 编辑 / 路由卡片' },
    { href: '/admin/tools', label: 'Tools', count: tools.length, desc: '工具目录 · ToolSpec（builtin）' },
    { href: '/admin/skills', label: 'Skills', count: skills.length, desc: 'SKILL.md 技能库 · 按需读取' },
    { href: '/admin/methodologies', label: '方法论', count: methods.length, desc: 'SOP / 质量规范 · 常驻注入' },
  ];

  return (
    <div className="v-admin-page v-admin-overview">
      <header className="v-admin-head v-overview-hero">
        <div className="v-admin-head-copy">
          <div className="v-eyebrow">AGENT PLATFORM / 调度中枢</div>
          <h1>调度，<em>有迹可循。</em></h1>
          <p className="v-admin-lede">
            在这里维护 Agent、工具、技能与方法论。调度内核 = Router（规则 → embedding → LLM 分类）· Agent Registry · ToolSpec + Executor。
            这里的修改<strong>下个请求生效</strong>，不用发版。
          </p>
        </div>
        <span className="v-admin-meta">
          <i className="v-live-dot" aria-hidden="true" />
          本地数据 · 实时读取
        </span>
      </header>

      <div className="v-stat-ledger">
        {cards.map((c) => (
          <Link key={c.href} href={c.href} className="v-stat-item" title={`进入 ${c.label}`}>
            <span className="v-stat-label">{c.label}</span>
            <span className="v-stat-num">{String(c.count).padStart(2, '0')}</span>
            <span className="v-stat-desc" title={c.desc}>{c.desc}</span>
            <span className="v-stat-arrow" aria-hidden="true"><ArrowUpRight size={13} /></span>
          </Link>
        ))}
      </div>

      <section className="v-admin-panel">
        <div className="v-panel-head">
          <div className="v-panel-head-title">
            <Layers size={15} aria-hidden="true" />
            <b>最近的路由决策</b>
          </div>
          <div className="v-panel-head-meta">
            <span>规则 → Embedding → LLM</span>
            <span className="sep" />
            <span>NEWEST FIRST</span>
          </div>
        </div>
        <div className="v-panel-scroll">
          <table className="v-route-table">
            <colgroup>
              <col style={{ width: 112 }} />
              <col style={{ width: 120 }} />
              <col style={{ width: 164 }} />
              <col style={{ width: 128 }} />
              <col style={{ width: 288 }} />
              <col />
            </colgroup>
            <thead>
              <tr>
                <th>时间</th>
                <th>方式</th>
                <th>路由到</th>
                <th>置信度</th>
                <th>请求</th>
                <th>依据</th>
              </tr>
            </thead>
            <tbody>
              {routes.length === 0 && (
                <tr>
                  <td colSpan={6} className="v-empty-cell">暂无路由记录。发送一个任务后，最新的路由决策会出现在这里。</td>
                </tr>
              )}
              {routes.map((r, i) => {
                const confidence =
                  typeof r.confidence === 'number'
                    ? Math.max(0, Math.min(1, r.confidence))
                    : null;
                const agentSlug = r.agentSlug || '—';
                const isPlum =
                  agentSlug.includes('coding') || agentSlug.includes('code');
                return (
                  <tr key={`${r.id}-${i}`}>
                    <td className="v-route-time" title={r.createdAt || undefined}>
                      {r.createdAt?.slice(5, 19)?.replace('T', ' ') || '—'}
                    </td>
                    <td>
                      <span className={`v-method-tag ${methodTone(String(r.method || ''))}`} title={r.method || undefined}>
                        {r.method || '—'}
                      </span>
                    </td>
                    <td>
                      <span className={`v-route-agent${isPlum ? ' is-plum' : ''}`} title={agentSlug}>
                        <i aria-hidden="true" />
                        {agentSlug}
                      </span>
                    </td>
                    <td>
                      <span className="v-confidence">
                        {confidence !== null && (
                          <span className="v-confidence-bar" aria-hidden="true">
                            <i style={{ width: `${confidence * 100}%` }} />
                          </span>
                        )}
                        <span>{r.confidence ?? '—'}</span>
                      </span>
                    </td>
                    <td><span className="v-route-prompt" title={r.prompt || undefined}>{r.prompt || '—'}</span></td>
                    <td><span className="v-route-reason" title={r.reason || undefined}>{r.reason || '—'}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <p className="v-admin-footnote">
        <span>仅保留最近 12 条路由决策，新的在前。点击上方任一目录进入维护。</span>
        <span className="v-mono">SQLITE · LOCAL-FIRST</span>
      </p>
    </div>
  );
}
