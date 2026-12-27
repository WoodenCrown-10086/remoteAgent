import { CheckCircle2, Info } from 'lucide-react';
import { initDb } from '@/db/db';
import { requireAdminPage } from '@/lib/admin-auth';
import { listToolDefs } from '@/agent/platform/repo';

export const dynamic = 'force-dynamic';

export default async function AdminToolsPage() {
  await requireAdminPage();
  await initDb();
  const tools = await listToolDefs();
  const activeCount = tools.filter((t) => t.status === 'active').length;

  return (
    <div className="v-admin-page">
      <header className="v-admin-head">
        <div className="v-admin-head-copy">
          <div className="v-eyebrow">CATALOGUE / TOOLSPEC</div>
          <h1><span className="v-latin">Tools</span> <em>目录</em></h1>
          <p className="v-admin-lede">
            ToolSpec 目录（builtin · runtime-bound）。实现代码只有一份（<code>src/agent/platform/builtin-tools.ts</code>），
            多个 Agent 绑定同一个 tool id；运行时按本次 RunContext（sandbox 等）实例化。MCP 接入下一阶段。
          </p>
        </div>
        <div className="v-admin-head-side">
          <span className="v-admin-meta">
            <i className="v-live-dot" aria-hidden="true" />
            {tools.length} 个工具 · {activeCount} 个可用
          </span>
        </div>
      </header>

      <section className="v-admin-panel v-tools-panel">
        <div className="v-panel-head">
          <div className="v-panel-head-title">
            <CheckCircle2 size={15} aria-hidden="true" />
            <b>ToolSpec · builtin · runtime-bound</b>
          </div>
          <div className="v-panel-head-meta">
            <span>多个 Agent 可绑定同一工具 ID</span>
            <span className="sep" />
            <span>{String(tools.length).padStart(2, '0')} TOOLS</span>
          </div>
        </div>
        <div className="v-panel-scroll">
          <table className="v-tools-table">
            <colgroup>
              <col style={{ width: 173 }} />
              <col style={{ width: '34%' }} />
              <col style={{ width: '17%' }} />
              <col style={{ width: 134 }} />
              <col />
            </colgroup>
            <thead>
              <tr>
                <th>工具 ID</th>
                <th>用途</th>
                <th>能力</th>
                <th>依赖</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {tools.length === 0 && (
                <tr>
                  <td colSpan={5} className="v-empty-cell">暂无工具定义。</td>
                </tr>
              )}
              {tools.map((t) => {
                const caps = (t.capabilities || []).filter(Boolean);
                const requires = (t.requires || []).filter(Boolean);
                const active = t.status === 'active';
                return (
                  <tr key={t.id}>
                    <td>
                      <span className="v-tool-id" title={t.id}>{t.id}</span>
                    </td>
                    <td>
                      <span className="v-tool-desc" title={t.description}>{t.description}</span>
                    </td>
                    <td>
                      <span className="v-tools-caps">
                        {caps.length > 0 ? (
                          caps.map((cap, i) => (
                            <span
                              key={cap}
                              className={`v-mini-chip ${i % 3 === 0 ? '' : i % 3 === 1 ? 'is-teal' : 'is-plum'}`}
                              title={cap}
                            >
                              {cap}
                            </span>
                          ))
                        ) : (
                          <span className="v-tool-requires">—</span>
                        )}
                      </span>
                    </td>
                    <td>
                      <span className="v-tool-requires" title={requires.join(', ') || undefined}>
                        {requires.length > 0 ? requires.join(', ') : '—'}
                      </span>
                    </td>
                    <td>
                      <span className={`v-ready-line${active ? '' : ' is-off'}`} title={`status: ${t.status}`}>
                        <i aria-hidden="true" />
                        {active ? 'ready' : t.status}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="v-tools-foot">
          <span style={{ display: 'inline-flex', alignItems: 'flex-start', gap: 6 }}>
            <Info size={13} aria-hidden="true" style={{ marginTop: 2, color: 'var(--v-cyan-ink)' }} />
            工具实现位于平台内核；修改 Agent 的绑定不会改变工具本身，MCP 接入在下一阶段。
          </span>
          <span className="v-mono">TOOLSPEC · BUILTIN · RUNTIME-BOUND</span>
        </div>
      </section>
    </div>
  );
}
