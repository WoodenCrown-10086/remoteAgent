'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Info, Loader2, Save, Trash2, X } from 'lucide-react';

interface SkillItem {
  id: string;
  name: string;
  description: string;
  body: string;
  triggers: string;
  version: number;
}

/**
 * Skills 书架 / 手稿 · PRISM VEIL
 * 原组件的新建 / 编辑 / 保存 / 取消 / 删除与刷新逻辑完整保留；
 * 左侧书目替代卡片堆叠，右侧手稿区在同一块玻璃里完成。
 */
export default function SkillsManager({ initial }: { initial: SkillItem[] }) {
  const router = useRouter();
  const [items, setItems] = useState(initial);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [triggers, setTriggers] = useState('');
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function refresh() {
    const r = await fetch('/api/admin/skills');
    if (r.ok) setItems((await r.json()).skills);
    router.refresh();
  }

  function resetForm() {
    setEditingId(null);
    setName('');
    setDescription('');
    setTriggers('');
    setBody('');
    setError('');
  }

  function startEdit(s: SkillItem) {
    setEditingId(s.id);
    setName(s.name);
    setDescription(s.description);
    setTriggers(s.triggers || '');
    setBody(s.body);
    setError('');
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const url = editingId ? `/api/admin/skills/${editingId}` : '/api/admin/skills';
      const res = await fetch(url, {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, description, triggers, body }),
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

  async function remove(id: string, skillName: string) {
    if (!confirm(`删除 skill「${skillName}」？`)) return;
    const res = await fetch(`/api/admin/skills/${id}`, { method: 'DELETE' });
    if (res.ok) {
      if (editingId === id) resetForm();
      await refresh();
    } else {
      setError('删除失败');
    }
  }

  const editingItem = items.find((s) => s.id === editingId);

  return (
    <section className="v-admin-panel v-split-editor">
      <aside className="v-book-pane" aria-label="Skills 书目">
        <div className="v-book-head">
          <div className="v-eyebrow">INDEX / 技能书目</div>
          <h2>全部 Skill</h2>
        </div>
        <div className="v-book-meta">
          <span>{items.length} 份手稿</span>
          <span className="v-mono">{editingId ? 'EDITING' : 'NEW ENTRY'}</span>
        </div>
        {items.length === 0 ? (
          <p className="v-book-empty">还没有 Skill。在右侧写下第一份手稿。</p>
        ) : (
          <div className="v-book-list">
            {items.map((s, i) => (
              <div key={`${s.id}-${i}`} className={`v-book-item${editingId === s.id ? ' is-active' : ''}`}>
                <button
                  type="button"
                  className="v-book-main"
                  onClick={() => startEdit(s)}
                  title={`编辑 ${s.name}`}
                >
                  <span className="v-book-title-line">
                    <b title={s.name}>{s.name}</b>
                    <span className="v-book-ver">v{s.version}</span>
                  </span>
                  <span className="v-book-desc" title={s.description || undefined}>
                    {s.description || '暂无描述'}
                  </span>
                </button>
                <button
                  type="button"
                  className="v-icon-btn v-icon-btn-sm v-book-del"
                  onClick={() => remove(s.id, s.name)}
                  title={`删除 ${s.name}`}
                  aria-label={`删除 ${s.name}`}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
        )}
        <button type="button" className="v-book-new" onClick={resetForm}>
          <span aria-hidden="true">＋</span> 新建 Skill
        </button>
      </aside>

      <div className="v-editor-pane">
        <div className="v-editor-head">
          <div style={{ minWidth: 0 }}>
            <div className="v-eyebrow">EDITING / SKILL</div>
            <h2 title={editingId ? name || '未命名 Skill' : '新建 Skill'}>
              {editingId ? name || '未命名 Skill' : '新建 Skill'}
            </h2>
            <p>
              {editingId
                ? '修改后保存会递增版本；也可以从左侧切换其他 Skill。'
                : '写一份清晰的手稿，Agent 只在需要时按名称读取全文。'}
            </p>
          </div>
          <span className={`v-editor-state${editingId ? '' : ' is-new'}`}>
            {editingId ? `正在编辑 v${editingItem?.version ?? 1}` : 'NEW'}
          </span>
        </div>

        <form onSubmit={save} className="v-editor-body">
          <div className="v-field-grid is-three">
            <div className="v-field-group">
              <label className="v-field-label" htmlFor="admin-skill-name">name</label>
              <div className="v-input-wrap">
                <input
                  id="admin-skill-name"
                  className="v-input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={49}
                  autoComplete="off"
                  placeholder="report-style（字母/数字/-/_）"
                />
              </div>
            </div>
            <div className="v-field-group">
              <label className="v-field-label" htmlFor="admin-skill-description">description</label>
              <div className="v-input-wrap">
                <input
                  id="admin-skill-description"
                  className="v-input"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  maxLength={240}
                  placeholder="一句话描述用途"
                />
              </div>
            </div>
            <div className="v-field-group">
              <label className="v-field-label" htmlFor="admin-skill-triggers">triggers <span className="v-field-hint is-inline">何时适用</span></label>
              <div className="v-input-wrap">
                <input
                  id="admin-skill-triggers"
                  className="v-input"
                  value={triggers}
                  onChange={(e) => setTriggers(e.target.value)}
                  maxLength={240}
                  placeholder="React、Hook、单测…"
                />
              </div>
            </div>
          </div>
          <div className="v-field-group">
            <label className="v-field-label" htmlFor="admin-skill-body">body <span className="v-field-hint is-inline">SKILL.md 正文 · Markdown</span></label>
            <textarea
              id="admin-skill-body"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={9}
              maxLength={50000}
              spellCheck={false}
              placeholder="写清楚角色、适用场景、步骤与验收标准…"
              className="v-textarea is-mono"
            />
          </div>
          {error && <p className="v-form-error" role="alert">{error}</p>}
          <div className="v-editor-actions">
            <span className="v-editor-hint">
              <Info size={12} aria-hidden="true" />
              name 用字母 / 数字 / - / _；Agent 需要时才由 read_skill 读取全文。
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
              <button type="submit" disabled={busy || !name || !body} className="v-btn v-btn-primary">
                {busy ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}
                {busy ? '保存中…' : editingId ? '保存修改' : '新建 Skill'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </section>
  );
}
