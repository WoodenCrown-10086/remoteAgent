'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Info, Loader2, Save, Trash2, X } from 'lucide-react';

interface MethodologyItem {
  id: string;
  name: string;
  description: string;
  content: string;
  version: number;
}

/**
 * 方法论书架 / 手稿 · PRISM VEIL
 * 数据读取、保存、删除、刷新逻辑保持原样，只重排为左侧书目 + 右侧手稿。
 */
export default function MethodologyManager({ initial }: { initial: MethodologyItem[] }) {
  const router = useRouter();
  const [items, setItems] = useState(initial);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [content, setContent] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function refresh() {
    const r = await fetch('/api/admin/methodologies');
    if (r.ok) setItems((await r.json()).methodologies);
    router.refresh();
  }

  function resetForm() {
    setEditingId(null);
    setName('');
    setDescription('');
    setContent('');
    setError('');
  }

  function startEdit(m: MethodologyItem) {
    setEditingId(m.id);
    setName(m.name);
    setDescription(m.description);
    setContent(m.content);
    setError('');
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const url = editingId ? `/api/admin/methodologies/${editingId}` : '/api/admin/methodologies';
      const res = await fetch(url, {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, description, content }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || `保存失败 (${res.status})`);
        return;
      }
      resetForm();
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string, mName: string) {
    if (!confirm(`删除方法论「${mName}」？`)) return;
    const res = await fetch(`/api/admin/methodologies/${id}`, { method: 'DELETE' });
    if (res.ok) {
      if (editingId === id) resetForm();
      await refresh();
    } else {
      setError('删除失败');
    }
  }

  const editingItem = items.find((m) => m.id === editingId);

  return (
    <section className="v-admin-panel v-split-editor">
      <aside className="v-book-pane" aria-label="方法论书目">
        <div className="v-book-head">
          <div className="v-eyebrow">INDEX / 准则书目</div>
          <h2>全部手稿</h2>
        </div>
        <div className="v-book-meta">
          <span>{items.length} 条准则 · 常驻注入</span>
          <span className="v-mono">{editingId ? 'EDITING' : 'NEW ENTRY'}</span>
        </div>
        {items.length === 0 ? (
          <p className="v-book-empty">还没有方法论。在右侧写下第一条准则。</p>
        ) : (
          <div className="v-book-list">
            {items.map((m, i) => (
              <div key={`${m.id}-${i}`} className={`v-book-item${editingId === m.id ? ' is-active' : ''}`}>
                <button
                  type="button"
                  className="v-book-main"
                  onClick={() => startEdit(m)}
                  title={`编辑 ${m.name}`}
                >
                  <span className="v-book-title-line">
                    <b title={m.name}>{m.name}</b>
                    <span className="v-book-ver">v{m.version}</span>
                  </span>
                  <span className="v-book-desc" title={m.description || undefined}>
                    {m.description || '暂无描述'}
                  </span>
                </button>
                <button
                  type="button"
                  className="v-icon-btn v-icon-btn-sm v-book-del"
                  onClick={() => remove(m.id, m.name)}
                  title={`删除 ${m.name}`}
                  aria-label={`删除 ${m.name}`}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
        )}
        <button type="button" className="v-book-new" onClick={resetForm}>
          <span aria-hidden="true">＋</span> 新建方法论
        </button>
      </aside>

      <div className="v-editor-pane">
        <div className="v-editor-head">
          <div style={{ minWidth: 0 }}>
            <div className="v-eyebrow">EDITING / METHODOLOGY</div>
            <h2 title={editingId ? name || '未命名方法论' : '新建方法论'}>
              {editingId ? name || '未命名方法论' : '新建方法论'}
            </h2>
            <p>
              {editingId
                ? '修改后保存会递增版本；方法论会在任务开始时常驻进入绑定 Agent 的 prompt。'
                : '写下一条短而明确的判断准则；它会被常驻注入，而不是按需读取。'}
            </p>
          </div>
          <span className={`v-editor-state${editingId ? '' : ' is-new'}`}>
            {editingId ? `正在编辑 v${editingItem?.version ?? 1}` : 'NEW'}
          </span>
        </div>

        <form onSubmit={save} className="v-editor-body">
          <div className="v-field-grid">
            <div className="v-field-group">
              <label className="v-field-label" htmlFor="admin-method-name">name</label>
              <div className="v-input-wrap">
                <input
                  id="admin-method-name"
                  className="v-input v-input-ui"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={120}
                  placeholder="报表设计规范"
                />
              </div>
            </div>
            <div className="v-field-group">
              <label className="v-field-label" htmlFor="admin-method-desc">description</label>
              <div className="v-input-wrap">
                <input
                  id="admin-method-desc"
                  className="v-input v-input-ui"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  maxLength={400}
                  placeholder="一句话说明它约束什么"
                />
              </div>
            </div>
          </div>
          <div className="v-field-group">
            <label className="v-field-label" htmlFor="admin-method-content">
              content <span className="v-field-hint is-inline">SOP / checklist / 质量规范 · 会常驻注入绑定 Agent 的 prompt</span>
            </label>
            <textarea
              id="admin-method-content"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={9}
              maxLength={30000}
              spellCheck={false}
              placeholder="写清楚准则、步骤与验收标准…"
              className="v-textarea is-mono"
            />
          </div>
          {error && <p className="v-form-error" role="alert">{error}</p>}
          <div className="v-editor-actions">
            <span className="v-editor-hint">
              <Info size={12} aria-hidden="true" />
              Skills 按需读取；方法论在每次任务开始时常驻注入。保持短而明确。
            </span>
            <div className="v-editor-btns">
              {editingId && (
                <>
                  <button type="button" className="v-btn v-btn-ghost" onClick={resetForm}>
                    <X size={12} /> 取消
                  </button>
                  <button
                    type="button"
                    className="v-btn v-btn-danger"
                    onClick={() => editingItem && remove(editingItem.id, editingItem.name)}
                  >
                    <Trash2 size={12} /> 删除
                  </button>
                </>
              )}
              <button type="submit" disabled={busy || !name || !content} className="v-btn v-btn-primary">
                {busy ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}
                {busy ? '保存中…' : editingId ? '保存修改' : '新建方法论'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </section>
  );
}
