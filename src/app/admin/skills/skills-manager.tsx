'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

interface SkillItem {
  id: string;
  name: string;
  description: string;
  body: string;
  triggers: string;
  version: number;
}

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

  return (
    <div className="space-y-4">
      <div className="rounded-lg border bg-white p-3 text-xs">
        <div className="mb-2 font-medium">{editingId ? '编辑 Skill' : '新建 Skill'}</div>
        <form onSubmit={save} className="space-y-2">
          <div className="grid gap-2 md:grid-cols-3">
            <label className="block">
              <span>name（read_skill 用，字母/数字/-/_）</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1 w-full rounded border px-2 py-1"
                placeholder="report-style"
              />
            </label>
            <label className="block">
              <span>description</span>
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="mt-1 w-full rounded border px-2 py-1"
              />
            </label>
            <label className="block">
              <span>triggers（何时适用）</span>
              <input
                value={triggers}
                onChange={(e) => setTriggers(e.target.value)}
                className="mt-1 w-full rounded border px-2 py-1"
              />
            </label>
          </div>
          <label className="block">
            <span>body（SKILL.md 正文）</span>
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={6}
              className="mt-1 w-full rounded border px-2 py-1 font-mono text-xs"
            />
          </label>
          {error && <p className="text-red-600">{error}</p>}
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy || !name || !body}
              className="rounded bg-zinc-900 px-3 py-1 text-white disabled:opacity-40"
            >
              {busy ? '保存中…' : editingId ? '保存修改' : '新建 Skill'}
            </button>
            {editingId && (
              <button type="button" onClick={resetForm} className="rounded border px-3 py-1">
                取消
              </button>
            )}
          </div>
        </form>
      </div>

      <div className="space-y-2">
        {items.map((s) => (
          <div key={s.id} className="rounded-lg border bg-white p-3 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-mono font-medium">{s.name}</span>
              <span className="text-zinc-400">v{s.version}</span>
              {s.triggers && <span className="text-zinc-400">· {s.triggers}</span>}
              <button
                onClick={() => startEdit(s)}
                className="ml-auto rounded border px-2 py-0.5"
              >
                编辑
              </button>
              <button
                onClick={() => remove(s.id, s.name)}
                className="rounded border border-red-200 px-2 py-0.5 text-red-600"
              >
                删除
              </button>
            </div>
            <p className="mt-1 text-zinc-500">{s.description}</p>
            <p className="mt-1 max-h-20 overflow-hidden whitespace-pre-wrap text-zinc-400">
              {s.body.slice(0, 300)}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}
