'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

interface MethodologyItem {
  id: string;
  name: string;
  description: string;
  content: string;
  version: number;
}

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

  return (
    <div className="space-y-4">
      <div className="rounded-lg border bg-white p-3 text-xs">
        <div className="mb-2 font-medium">{editingId ? '编辑方法论' : '新建方法论'}</div>
        <form onSubmit={save} className="space-y-2">
          <div className="grid gap-2 md:grid-cols-2">
            <label className="block">
              <span>name</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1 w-full rounded border px-2 py-1"
                placeholder="报表设计规范"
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
          </div>
          <label className="block">
            <span>content（SOP / checklist / 质量规范，会常驻注入绑定它的 Agent 的 prompt）</span>
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={7}
              className="mt-1 w-full rounded border px-2 py-1 font-mono text-xs"
            />
          </label>
          {error && <p className="text-red-600">{error}</p>}
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy || !name || !content}
              className="rounded bg-zinc-900 px-3 py-1 text-white disabled:opacity-40"
            >
              {busy ? '保存中…' : editingId ? '保存修改' : '新建方法论'}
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
        {items.map((m) => (
          <div key={m.id} className="rounded-lg border bg-white p-3 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-medium">{m.name}</span>
              <span className="text-zinc-400">v{m.version}</span>
              <button onClick={() => startEdit(m)} className="ml-auto rounded border px-2 py-0.5">
                编辑
              </button>
              <button
                onClick={() => remove(m.id, m.name)}
                className="rounded border border-red-200 px-2 py-0.5 text-red-600"
              >
                删除
              </button>
            </div>
            <p className="mt-1 text-zinc-500">{m.description}</p>
            <p className="mt-1 max-h-20 overflow-hidden whitespace-pre-wrap text-zinc-400">
              {m.content.slice(0, 300)}
            </p>
            <p className="mt-1 font-mono text-[10px] text-zinc-300">id: {m.id}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
