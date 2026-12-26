'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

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

  return (
    <form onSubmit={save} className="space-y-4">
      {isEngine && (
        <div className="rounded border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-700">
          内置引擎 Agent（engine = <code>{c.engine}</code>）：prompt / tools / 验证由该 engine 提供。
          这里可改名称、描述、关键词、示例、启用状态；prompt/tools 等字段不会生效。
        </div>
      )}

      <div className="grid gap-3 md:grid-cols-2">
        <label className="block text-xs">
          <span className="font-medium">slug（唯一路由 id）</span>
          <input
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            disabled={isEngine}
            placeholder="report-designer"
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm disabled:bg-zinc-100"
          />
        </label>
        <label className="block text-xs">
          <span className="font-medium">name</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="报表设计师 Agent"
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
          />
        </label>
      </div>

      <label className="block text-xs">
        <span className="font-medium">description（Router 看到的能力描述）</span>
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={2}
          className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
        />
      </label>

      <div className="grid gap-3 md:grid-cols-2">
        <label className="block text-xs">
          <span className="font-medium">keywords（规则路由，每行一个）</span>
          <textarea
            value={keywords}
            onChange={(e) => setKeywords(e.target.value)}
            rows={4}
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
          />
        </label>
        <label className="block text-xs">
          <span className="font-medium">examples（embedding / LLM 路由用，每行一条）</span>
          <textarea
            value={examples}
            onChange={(e) => setExamples(e.target.value)}
            rows={4}
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
          />
        </label>
      </div>

      <label className="block text-xs">
        <span className="font-medium">systemPrompt（Prompt Agent 的人设/职责）</span>
        <textarea
          value={systemPrompt}
          onChange={(e) => setSystemPrompt(e.target.value)}
          rows={10}
          disabled={isEngine}
          className="mt-1 w-full rounded border px-2 py-1.5 font-mono text-xs disabled:bg-zinc-100"
        />
      </label>

      <div className="grid gap-3 md:grid-cols-3">
        <label className="block text-xs">
          <span className="font-medium">model（可留空）</span>
          <input
            value={model}
            onChange={(e) => setModel(e.target.value)}
            disabled={isEngine}
            placeholder="deepseek-v4-flash"
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm disabled:bg-zinc-100"
          />
        </label>
        <label className="block text-xs">
          <span className="font-medium">maxSteps</span>
          <input
            value={maxSteps}
            onChange={(e) => setMaxSteps(e.target.value)}
            type="number"
            min={1}
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
          />
        </label>
        <label className="block text-xs">
          <span className="font-medium">status</span>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
          >
            <option value="active">active（参与路由）</option>
            <option value="disabled">disabled（不参与路由）</option>
          </select>
        </label>
      </div>

      <div className={`grid gap-4 ${isEngine ? 'pointer-events-none opacity-50' : ''}`}>
        <fieldset className="rounded border p-3">
          <legend className="px-1 text-xs font-medium">Tools（绑定 ToolSpec id，运行时会用本次 RunContext 实例化）</legend>
          <div className="grid max-h-56 grid-cols-2 gap-1 overflow-auto text-xs md:grid-cols-3">
            {tools.map((t) => (
              <label key={t.id} className="flex items-start gap-1.5 py-0.5" title={t.description}>
                <input
                  type="checkbox"
                  checked={selectedTools.includes(t.id)}
                  onChange={() => toggle(selectedTools, setSelectedTools, t.id)}
                />
                <span>
                  {t.id}
                  <span className="ml-1 text-[10px] text-zinc-400">
                    {t.requires.join(',')}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="grid gap-4 md:grid-cols-2">
          <fieldset className="rounded border p-3">
            <legend className="px-1 text-xs font-medium">Skills（渐进披露：清单进 prompt，按需 read_skill）</legend>
            <div className="max-h-48 space-y-1 overflow-auto text-xs">
              {skills.map((s) => (
                <label key={s.name} className="flex items-start gap-1.5" title={s.description}>
                  <input
                    type="checkbox"
                    checked={selectedSkills.includes(s.name)}
                    onChange={() => toggle(selectedSkills, setSelectedSkills, s.name)}
                  />
                  <span>{s.name}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className="rounded border p-3">
            <legend className="px-1 text-xs font-medium">方法论（常驻注入 prompt）</legend>
            <div className="max-h-48 space-y-1 overflow-auto text-xs">
              {methodologies.map((m) => (
                <label key={m.id} className="flex items-start gap-1.5" title={m.description}>
                  <input
                    type="checkbox"
                    checked={selectedMethods.includes(m.id)}
                    onChange={() => toggle(selectedMethods, setSelectedMethods, m.id)}
                  />
                  <span>{m.name}</span>
                </label>
              ))}
            </div>
          </fieldset>
        </div>
      </div>

      {error && <p className="rounded bg-red-50 px-2 py-1 text-xs text-red-700">{error}</p>}

      <div className="flex items-center gap-2">
        <button
          type="submit"
          disabled={busy}
          className="rounded bg-zinc-900 px-3 py-1.5 text-sm text-white disabled:opacity-40"
        >
          {busy ? '保存中…' : mode === 'new' ? '创建 Agent' : '保存'}
        </button>
        <button
          type="button"
          onClick={() => router.push('/admin/agents')}
          className="rounded border px-3 py-1.5 text-sm"
        >
          取消
        </button>
        {mode === 'edit' && (
          <button
            type="button"
            onClick={remove}
            className="ml-auto rounded border border-red-200 px-3 py-1.5 text-sm text-red-600"
          >
            删除
          </button>
        )}
      </div>
    </form>
  );
}
