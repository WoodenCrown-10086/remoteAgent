import Link from 'next/link';
import { ArrowUpRight, Code2, Layers, Plus, Search } from 'lucide-react';
import { initDb } from '@/db/db';
import { requireAdminPage } from '@/lib/admin-auth';
import { listAgentDefs } from '@/agent/platform/repo';

export const dynamic = 'force-dynamic';

const TONES = ['', 'tone-teal', 'tone-plum', 'tone-almond'];

export default async function AdminAgentsPage() {
  await requireAdminPage();
  await initDb();
  const agents = await listAgentDefs();
  const activeCount = agents.filter((a) => a.status === 'active').length;

  return (
    <div className="v-admin-page">
      <header className="v-admin-head">
        <div className="v-admin-head-copy">
          <div className="v-eyebrow">REGISTRY / 调度名录</div>
          <h1><span className="v-latin">Agents</span> <em>名录</em></h1>
          <p className="v-admin-lede">
            Agent Registry — Router 会从 <code>status=active</code> 的 Agent 里选入口。新建后无需发版，下个请求生效。
          </p>
        </div>
        <div className="v-admin-head-side">
          <span className="v-admin-meta">{agents.length} 个角色 · {activeCount} 个运行中</span>
          <Link href="/admin/agents/new" className="v-btn v-btn-primary">
            <Plus size={15} />
            新建 Agent
          </Link>
        </div>
      </header>

      <section className="v-admin-panel">
        <div className="v-roster-head">
          <span>角色 / 路由名</span>
          <span>职责</span>
          <span>引擎</span>
          <span>状态</span>
          <span />
        </div>
        <div className="v-roster">
          {agents.length === 0 && (
            <p className="v-empty-cell" style={{ margin: 0 }}>
              还没有 Agent。点击右上角「新建 Agent」，为平台添加第一个可调度的角色。
            </p>
          )}
          {agents.map((a, i) => {
            const isEngine = Boolean(a.config.engine);
            const glyph = (a.name || 'A').trim().charAt(0).toUpperCase();
            const keywords = (a.config.keywords || []).join(' / ') || '—';
            const isActive = a.status === 'active';
            return (
              <Link
                key={`${a.id}-${i}`}
                href={`/admin/agents/${a.id}`}
                className="v-roster-row"
                title={`编辑 ${a.name}`}
              >
                <span className="v-roster-id">
                  <span className={`v-roster-glyph ${TONES[i % TONES.length]}`} aria-hidden="true">{glyph}</span>
                  <span className="v-roster-name">
                    <b title={a.name}>{a.name}</b>
                    <small title={a.slug}>{a.slug}<span aria-hidden="true"> · v{a.version}</span></small>
                  </span>
                </span>
                <span className="v-roster-desc">
                  <span className="v-roster-desc-text" title={a.description || undefined}>{a.description || '还没有填写职责描述。'}</span>
                  <span className="v-roster-keywords" title={keywords}>keywords: {keywords}</span>
                </span>
                <span className="v-engine-tag" title={isEngine ? `engine: ${a.config.engine}` : 'prompt-agent'}>
                  {isEngine ? <Code2 size={13} /> : a.config.tools?.length ? <Layers size={13} /> : <Search size={13} />}
                  <span>{isEngine ? a.config.engine : 'prompt-agent'}</span>
                </span>
                <span className={`v-status-line${isActive ? '' : ' is-off'}`} title={`status: ${a.status}`}>
                  <i aria-hidden="true" />
                  {isActive ? '运行中' : '已停用'}
                </span>
                <span className="v-roster-arrow" aria-hidden="true"><ArrowUpRight size={14} /></span>
              </Link>
            );
          })}
        </div>
      </section>

      <p className="v-admin-footnote">
        <span>点击任一角色进入编辑：名称、职责描述、关键词与能力绑定都可在下个请求生效。</span>
        <span className="v-mono">AGENT REGISTRY · {String(agents.length).padStart(2, '0')} ROLES</span>
      </p>
    </div>
  );
}
