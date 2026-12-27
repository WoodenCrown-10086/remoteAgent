'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Info, Save, Trash2 } from 'lucide-react';

export interface AgentFormTool {
  id: string;
  description: string;
  requires: string[];
}

export interface AgentFormSkill {
  name: string;
  description: string;
}

export interface AgentFormMethodology {
  id: string;
  name: string;
  description: string;
}

export interface AgentFormInitial {
  id: string;
  slug: string;
  name: string;
  description: string;
  status: string;
  version: number;
  config: {
    engine?: string;
    systemPrompt?: string;
    model?: string;
    tools?: string[];
    skills?: string[];
    methodologies?: string[];
    keywords?: string[];
    examples?: string[];
    limits?: { maxSteps?: number };
  };
}

interface Props {
  mode: 'new' | 'edit';
  initial?: AgentFormInitial;
  tools: AgentFormTool[];
  skills: AgentFormSkill[];
  methodologies: AgentFormMethodology[];
}

export default function AgentForm({ mode, initial, tools, skills, methodologies }: Props) {
  const router = useRouter();
  const c = initial?.config || {};
  const isEngine = mode === 'edit' && !!c.engine;

  const [slug, setSlug] = useState(initial?.slug || '');
  const [name, setName] = useState(initial?.name || '');
  const [description, setDescription] = useState(initial?.description || '');
  const [status, setStatus] = useState(initial?.status || 'active');
  const [systemPrompt, setSystemPrompt] = useState(c.systemPrompt || '');
  const [model, setModel] = useState(c.model || '');
  const [keywords, setKeywords] = useState((c.keywords || []).join('\n'));
  const [examples, setExamples] = useState((c.examples || []).join('\n'));
  const [maxSteps, setMaxSteps] = useState(String(c.limits?.maxSteps ?? ''));
  const [selectedTools, setSelectedTools] = useState<string[]>(c.tools || []);
  const [selectedSkills, setSelectedSkills] = useState<string[]>(c.skills || []);
  const [selectedMethods, setSelectedMethods] = useState<string[]>(c.methodologies || []);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  function toggle(list: string[], setList: (v: string[]) => void, value: string) {
    setList(list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const body = {
      slug,
      name,
      description,
      status,
      systemPrompt,
      model,
      keywords,
      examples,
      tools: selectedTools,
      skills: selectedSkills,
      methodologies: selectedMethods,
      maxSteps: maxSteps ? Number(maxSteps) : undefined,
    };
    try {
      const url = mode === 'new' ? '/api/admin/agents' : `/api/admin/agents/${initial!.id}`;
      const res = await fetch(url, {
        method: mode === 'new' ? 'POST' : 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || `保存失败 (${res.status})`);
        return;
      }
      router.push('/admin/agents');
      router.refresh();
    } catch (err: any) {
      setError(String(err?.message || err));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!initial || !confirm(`删除 Agent「${initial.name}」？`)) return;
    setBusy(true);
    const res = await fetch(`/api/admin/agents/${initial.id}`, { method: 'DELETE' });
    setBusy(false);
    if (res.ok) {
      router.push('/admin/agents');
      router.refresh();
    } else {
      setError('删除失败');
    }
  }


  const hasIdentity = Boolean(slug.trim() && name.trim());
  const checklist = [
    {
      ok: hasIdentity,
      text: hasIdentity
        ? 'slug 与 name 已填写，可被路由识别'
        : '填写 slug 与 name，建立可路由的身份',
    },
    {
      ok: Boolean(description.trim()),
      text: description.trim()
        ? '已填写职责描述'
        : '补一句职责描述，让 Router 更懂它',
    },
    {
      ok: selectedTools.length > 0,
      text: selectedTools.length > 0
        ? `已绑定 ${selectedTools.length} 个 Tool`
        : '还没有绑定 Tool',
    },
    {
      ok: selectedSkills.length > 0 || selectedMethods.length > 0,
      text:
        selectedSkills.length > 0 || selectedMethods.length > 0
          ? `Skills ${selectedSkills.length} 项 · 方法论 ${selectedMethods.length} 项`
          : '尚未绑定 Skills / 方法论',
    },
    {
      ok: status === 'active',
      text: status === 'active' ? '状态 active，将参与路由' : '状态 disabled，暂不参与路由',
    },
  ];

  return (
    <form onSubmit={save} className="v-agent-form">
      {isEngine && (
        <div className="v-callout">
          <Info size={15} aria-hidden="true" />
          <span>
            内置引擎 Agent（engine = <code>{c.engine}</code>）：prompt / tools / 验证由该 engine 提供。
            这里可改名称、描述、关键词、示例、启用状态；prompt / tools 等字段不会生效。
          </span>
        </div>
      )}

      <div className="v-form-layout">
        <section className="v-admin-panel v-form-sheet">
          <div className="v-form-section">
            <div className="v-form-section-head">
              <span className="v-section-num">01</span>
              <div>
                <h2>给它一个清楚的身份</h2>
                <p>名称用于界面展示；slug 是路由与日志里的稳定标识。</p>
              </div>
            </div>

            <div className="v-field-grid">
              <div className="v-field-group">
                <label className="v-field-label" htmlFor="agent-slug">
                  slug <span className="v-field-hint is-inline">唯一路由 id</span>
                </label>
                <div className={`v-input-wrap${isEngine ? ' is-disabled' : ''}`}>
                  <input
                    id="agent-slug"
                    value={slug}
                    onChange={(e) => setSlug(e.target.value)}
                    disabled={isEngine}
                    placeholder="report-designer"
                    maxLength={49}
                    autoComplete="off"
                    className="v-input"
                    title="小写字母 / 数字 / 短横线，长度 2~49"
                  />
                </div>
                <p className="v-field-hint">小写字母、数字或短横线，2~49 个字符。</p>
              </div>
              <div className="v-field-group" style={{ marginTop: 0 }}>
                <label className="v-field-label" htmlFor="agent-name">name <span className="v-field-hint is-inline">显示名称</span></label>
                <div className="v-input-wrap">
                  <input
                    id="agent-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="报表设计师 Agent"
                    maxLength={80}
                    className="v-input v-input-ui"
                  />
                </div>
                <p className="v-field-hint">用于侧栏、名录与路由结果里的可读名称。</p>
              </div>
            </div>

            <div className="v-field-group">
              <label className="v-field-label" htmlFor="agent-description">description <span className="v-field-hint is-inline">Router 看到的能力描述</span></label>
              <textarea
                id="agent-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={2}
                maxLength={600}
                placeholder="说明这个角色能替用户完成什么、擅长哪些任务…"
                className="v-textarea"
              />
            </div>

            <div className="v-field-grid is-three">
              <div className="v-field-group">
                <label className="v-field-label" htmlFor="agent-model">model <span className="v-field-hint is-inline">可留空</span></label>
                <div className={`v-input-wrap${isEngine ? ' is-disabled' : ''}`}>
                  <input
                    id="agent-model"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    disabled={isEngine}
                    placeholder="deepseek-v4-flash"
                    maxLength={120}
                    className="v-input"
                  />
                </div>
              </div>
              <div className="v-field-group">
                <label className="v-field-label" htmlFor="agent-max-steps">maxSteps</label>
                <div className="v-input-wrap">
                  <input
                    id="agent-max-steps"
                    value={maxSteps}
                    onChange={(e) => setMaxSteps(e.target.value)}
                    type="number"
                    min={1}
                    placeholder="使用默认"
                    className="v-input"
                  />
                </div>
              </div>
              <div className="v-field-group">
                <label className="v-field-label" htmlFor="agent-status">status</label>
                <div className="v-select-wrap">
                  <select
                    id="agent-status"
                    value={status}
                    onChange={(e) => setStatus(e.target.value)}
                    className="v-select"
                  >
                    <option value="active">active（参与路由）</option>
                    <option value="disabled">disabled（不参与路由）</option>
                  </select>
                </div>
              </div>
            </div>
          </div>

          <div className="v-form-section">
            <div className="v-form-section-head">
              <span className="v-section-num">02</span>
              <div>
                <h2>告诉它如何工作</h2>
                <p>系统提示词描述职责与边界；关键词和示例帮助 Router 理解什么时候该找它。</p>
              </div>
            </div>

            <div className="v-field-group">
              <label className="v-field-label" htmlFor="agent-system-prompt">
                systemPrompt <span className="v-field-hint is-inline">Prompt Agent 的人设 / 职责</span>
              </label>
              <textarea
                id="agent-system-prompt"
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                rows={6}
                maxLength={30000}
                disabled={isEngine}
                placeholder="写清楚这个 Prompt Agent 的人设、职责、工作顺序与边界…"
                className="v-textarea is-mono v-prompt-area"
              />
            </div>

            <div className="v-field-grid">
              <div className="v-field-group">
                <label className="v-field-label" htmlFor="agent-keywords">keywords <span className="v-field-hint is-inline">规则路由，每行一个</span></label>
                <textarea
                  id="agent-keywords"
                  value={keywords}
                  onChange={(e) => setKeywords(e.target.value)}
                  rows={4}
                  maxLength={4000}
                  placeholder={'报表\n汇总\n设计师'}
                  className="v-textarea v-lines-area"
                />
              </div>
              <div className="v-field-group">
                <label className="v-field-label" htmlFor="agent-examples">examples <span className="v-field-hint is-inline">embedding / LLM 路由用，每行一条</span></label>
                <textarea
                  id="agent-examples"
                  value={examples}
                  onChange={(e) => setExamples(e.target.value)}
                  rows={4}
                  maxLength={8000}
                  placeholder={'帮我设计一份季度报表\n把数据整理成可下载的表格'}
                  className="v-textarea v-lines-area"
                />
              </div>
            </div>
          </div>

          <div className="v-form-section">
            <div className="v-form-section-head">
              <span className="v-section-num">03</span>
              <div>
                <h2>决定它能调用什么</h2>
                <p>只勾选这个角色确实需要的工具与知识，范围越清楚，行为越稳定。</p>
              </div>
            </div>

            <div className={`grid gap-4 ${isEngine ? 'pointer-events-none opacity-50' : ''}`}>
              <fieldset className="v-fieldset">
                <legend>Tools · {selectedTools.length} / {tools.length} <span>绑定 ToolSpec id，运行时按本次 RunContext 实例化</span></legend>
                <div className="v-check-grid">
                  {tools.map((t) => (
                    <label key={t.id} className="v-check-tile" title={t.description}>
                      <input
                        type="checkbox"
                        checked={selectedTools.includes(t.id)}
                        onChange={() => toggle(selectedTools, setSelectedTools, t.id)}
                      />
                      <span className="v-check-box" aria-hidden="true"><Check size={10} /></span>
                      <span className="v-check-copy">
                        <b title={t.id}>{t.id}</b>
                        <small title={t.description}>{t.requires.join(', ') || t.description}</small>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <div className="v-field-grid">
                <fieldset className="v-fieldset">
                  <legend>Skills · {selectedSkills.length} <span>渐进披露：清单进 prompt，按需 read_skill</span></legend>
                  <div className="v-check-grid is-skills">
                    {skills.map((s, i) => (
                      <label key={`${s.name}-${i}`} className="v-check-tile" title={s.description}>
                        <input
                          type="checkbox"
                          checked={selectedSkills.includes(s.name)}
                          onChange={() => toggle(selectedSkills, setSelectedSkills, s.name)}
                        />
                        <span className="v-check-box" aria-hidden="true"><Check size={10} /></span>
                        <span className="v-check-copy">
                          <b title={s.name}>{s.name}</b>
                          <small title={s.description}>{s.description}</small>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>

                <fieldset className="v-fieldset">
                  <legend>方法论 · {selectedMethods.length} <span>常驻注入 prompt</span></legend>
                  <div className="v-check-grid is-skills">
                    {methodologies.map((m, i) => (
                      <label key={`${m.id}-${i}`} className="v-check-tile" title={m.description}>
                        <input
                          type="checkbox"
                          checked={selectedMethods.includes(m.id)}
                          onChange={() => toggle(selectedMethods, setSelectedMethods, m.id)}
                        />
                        <span className="v-check-box" aria-hidden="true"><Check size={10} /></span>
                        <span className="v-check-copy">
                          <b title={m.name}>{m.name}</b>
                          <small title={m.description}>{m.description}</small>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              </div>
            </div>
          </div>

          {error && <p className="v-form-error" role="alert">{error}</p>}
        </section>

        <aside className="v-form-sticky">
          <div className="v-summary-card">
            <div className="v-eyebrow">LIVE PREVIEW / 实时摘要</div>
            <h3>{name.trim() || (mode === 'new' ? '未命名 Agent' : '未命名')}</h3>
            <p className="v-summary-sub">
              {description.trim() || '填写职责与描述后，这里会实时预览角色的摘要。'}
            </p>
            <div className="v-summary-rule" />
            <div className="v-summary-kv">
              <span>状态</span>
              <b>{status === 'active' ? '运行中 · 参与路由' : '已停用 · 不参与路由'}</b>
            </div>
            <div className="v-summary-kv">
              <span>引擎</span>
              <b className="v-mono" title={c.engine ? `engine: ${c.engine}` : 'prompt-agent'}>
                {c.engine ? c.engine : 'prompt-agent'}
              </b>
            </div>
            <div className="v-summary-kv"><span>Tools</span><b>{selectedTools.length} 项已绑定</b></div>
            <div className="v-summary-kv"><span>Skills</span><b>{selectedSkills.length} 项已绑定</b></div>
            <div className="v-summary-kv"><span>方法论</span><b>{selectedMethods.length} 项已绑定</b></div>
            <div className="v-summary-kv"><span>版本</span><b>v{initial?.version ?? 1}</b></div>
            <div className="v-summary-actions">
              <button type="submit" disabled={busy} className="v-btn v-btn-primary">
                <Save size={14} />
                {busy ? '保存中…' : mode === 'new' ? '创建 Agent' : '保存修改'}
              </button>
              <button
                type="button"
                onClick={() => router.push('/admin/agents')}
                className="v-btn v-btn-ghost"
              >
                取消
              </button>
            </div>
            {mode === 'edit' && (
              <button
                type="button"
                onClick={remove}
                disabled={busy}
                className="v-btn v-btn-danger v-summary-delete"
                title="删除这个 Agent（需要确认）"
              >
                <Trash2 size={12} />
                删除这个 Agent
              </button>
            )}
          </div>

          <div className="v-checklist-card">
            <div className="v-card-label">
              <Check size={12} aria-hidden="true" />
              READY CHECK / 发布前检查
            </div>
            {checklist.map((item, i) => (
              <div key={i} className={`v-checklist-item ${item.ok ? 'is-ok' : 'is-pending'}`}>
                {item.ok ? <Check size={12} aria-hidden="true" /> : <Info size={12} aria-hidden="true" />}
                <span>{item.text}</span>
              </div>
            ))}
            {isEngine && (
              <div className="v-checklist-item is-ok">
                <Info size={12} aria-hidden="true" />
                <span>内置引擎：prompt / tools 字段只读，不会生效</span>
              </div>
            )}
          </div>
        </aside>
      </div>
    </form>
  );
}
