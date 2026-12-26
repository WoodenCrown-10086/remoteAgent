'use client';

import { useMemo, useState } from 'react';
import { Download, FileText, Link2, ListChecks, Table2 } from 'lucide-react';

/** 与后端 artifacts 表对应（payload 已解析成对象） */
export interface ArtifactRecord {
  id: string;
  kind: string;
  title: string;
  description?: string | null;
  payload: any;
  createdAt?: string;
}

interface Props {
  artifacts: ArtifactRecord[];
  /** 表单提交时回传给 Agent（把填写内容作为新消息发出） */
  onSubmit?: (text: string) => void;
}

const KIND_META: Record<string, { label: string; icon: React.ReactNode }> = {
  table: { label: '表格', icon: <Table2 size={12} /> },
  form: { label: '表单', icon: <ListChecks size={12} /> },
  markdown: { label: '文档', icon: <FileText size={12} /> },
  links: { label: '来源', icon: <Link2 size={12} /> },
  kv: { label: '摘要', icon: <FileText size={12} /> },
};

interface Column {
  key: string;
  label: string;
}

function normalizeTable(payload: any): {
  columns: Column[];
  rows: Record<string, any>[];
  caption?: string;
} {
  const rawCols = Array.isArray(payload?.columns) ? payload.columns : [];
  let columns: Column[] = rawCols
    .map((c: any) =>
      typeof c === 'string'
        ? { key: c, label: c }
        : { key: String(c?.key ?? c?.name ?? ''), label: String(c?.label ?? c?.key ?? '') },
    )
    .filter((c: Column) => c.key.length > 0);

  const rawRows = Array.isArray(payload?.rows) ? payload.rows : [];
  let rows: Record<string, any>[] = [];
  if (rawRows.length > 0 && Array.isArray(rawRows[0])) {
    rows = rawRows.map((r: any[]) =>
      Object.fromEntries(columns.map((c, i) => [c.key, r[i]])),
    );
  } else {
    rows = rawRows.map((r: any) => (r && typeof r === 'object' ? r : {}));
  }
  if (columns.length === 0 && rows.length > 0) {
    columns = Object.keys(rows[0]).map((k) => ({ key: k, label: k }));
  }
  return {
    columns,
    rows,
    caption: typeof payload?.caption === 'string' ? payload.caption : undefined,
  };
}

function csvEscape(v: any): string {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function downloadCsv(title: string, columns: Column[], rows: Record<string, any>[]) {
  const csv =
    [columns.map((c) => csvEscape(c.label)).join(','), ...rows.map((r) => columns.map((c) => csvEscape(r[c.key])).join(','))].join('\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${title || 'table'}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function TableView({ art }: { art: ArtifactRecord }) {
  const { columns, rows, caption } = useMemo(() => normalizeTable(art.payload), [art.payload]);
  if (columns.length === 0) {
    return <pre className="text-xs whitespace-pre-wrap">{JSON.stringify(art.payload, null, 2)}</pre>;
  }
  return (
    <div>
      <div className="max-h-80 overflow-auto rounded border">
        <table className="w-full border-collapse text-xs">
          <thead className="sticky top-0 bg-muted">
            <tr>
              {columns.map((c) => (
                <th
                  key={c.key}
                  className="border-b px-2 py-1.5 text-left font-medium whitespace-nowrap"
                >
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="even:bg-muted/30">
                {columns.map((c) => (
                  <td key={c.key} className="border-b px-2 py-1 align-top">
                    {r[c.key] === null || r[c.key] === undefined || r[c.key] === ''
                      ? '—'
                      : String(r[c.key])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-1 flex items-center gap-2 text-[11px] text-muted-foreground">
        <span>
          共 {rows.length} 行 · {columns.length} 列
        </span>
        <button
          type="button"
          onClick={() => downloadCsv(art.title, columns, rows)}
          className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 hover:bg-muted"
        >
          <Download size={11} /> CSV
        </button>
      </div>
      {caption && <p className="mt-1 text-[11px] text-muted-foreground">{caption}</p>}
    </div>
  );
}

interface FormField {
  name: string;
  label?: string;
  type?: string;
  required?: boolean;
  options?: string[];
  placeholder?: string;
}

function FormView({ art, onSubmit }: { art: ArtifactRecord; onSubmit?: (text: string) => void }) {
  const fields: FormField[] = Array.isArray(art.payload?.fields) ? art.payload.fields : [];
  const [values, setValues] = useState<Record<string, any>>({});
  const [submitted, setSubmitted] = useState(false);

  if (fields.length === 0) {
    return <pre className="text-xs whitespace-pre-wrap">{JSON.stringify(art.payload, null, 2)}</pre>;
  }

  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        const text = `我填写了表单「${art.title}」：\n${JSON.stringify(values, null, 2)}`;
        onSubmit?.(text);
        setSubmitted(true);
      }}
    >
      {fields.map((f) => {
        const id = `${art.id}-${f.name}`;
        const label = f.label || f.name;
        return (
          <div key={f.name} className="flex flex-col gap-1">
            <label htmlFor={id} className="text-xs font-medium">
              {label}
              {f.required && <span className="text-red-500"> *</span>}
            </label>
            {f.type === 'textarea' ? (
              <textarea
                id={id}
                required={f.required}
                placeholder={f.placeholder}
                value={values[f.name] ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
                className="min-h-16 rounded border bg-background px-2 py-1 text-xs"
              />
            ) : f.type === 'select' ? (
              <select
                id={id}
                required={f.required}
                value={values[f.name] ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
                className="rounded border bg-background px-2 py-1 text-xs"
              >
                <option value="">请选择…</option>
                {(f.options || []).map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            ) : f.type === 'checkbox' ? (
              <input
                id={id}
                type="checkbox"
                checked={!!values[f.name]}
                onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.checked }))}
              />
            ) : (
              <input
                id={id}
                type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'}
                required={f.required}
                placeholder={f.placeholder}
                value={values[f.name] ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
                className="rounded border bg-background px-2 py-1 text-xs"
              />
            )}
          </div>
        );
      })}
      <div className="flex items-center gap-2">
        <button
          type="submit"
          disabled={!onSubmit}
          className="rounded bg-primary px-2 py-1 text-xs font-medium text-primary-foreground disabled:opacity-50"
        >
          {art.payload?.submitLabel || '提交'}
        </button>
        {submitted && <span className="text-[11px] text-muted-foreground">已提交给 Agent</span>}
      </div>
    </form>
  );
}

function ArtifactBody({ art, onSubmit }: { art: ArtifactRecord; onSubmit?: (text: string) => void }) {
  switch (art.kind) {
    case 'table':
      return <TableView art={art} />;
    case 'form':
      return <FormView art={art} onSubmit={onSubmit} />;
    case 'markdown':
      return (
        <pre className="text-xs whitespace-pre-wrap leading-relaxed">
          {art.payload?.markdown || art.payload?.text || JSON.stringify(art.payload)}
        </pre>
      );
    case 'links': {
      const links = Array.isArray(art.payload?.links) ? art.payload.links : [];
      return (
        <ul className="space-y-1 text-xs">
          {links.map((l: any, i: number) => (
            <li key={i} className="flex flex-wrap items-baseline gap-1">
              <a
                href={l.url}
                target="_blank"
                rel="noreferrer"
                className="text-blue-600 underline break-all"
              >
                {l.title || l.url}
              </a>
              {l.desc && <span className="text-muted-foreground">— {l.desc}</span>}
            </li>
          ))}
        </ul>
      );
    }
    case 'kv': {
      const items = Array.isArray(art.payload?.items) ? art.payload.items : [];
      return (
        <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 text-xs">
          {items.map((it: any, i: number) => (
            <div key={i} className="contents">
              <dt className="text-muted-foreground">{it.label}</dt>
              <dd>{String(it.value)}</dd>
            </div>
          ))}
        </dl>
      );
    }
    default:
      return <pre className="text-xs whitespace-pre-wrap">{JSON.stringify(art.payload, null, 2)}</pre>;
  }
}

export default function ArtifactView({ artifacts, onSubmit }: Props) {
  if (!artifacts || artifacts.length === 0) return null;
  return (
    <div className="space-y-2">
      {artifacts.map((art) => {
        const meta = KIND_META[art.kind] || { label: art.kind, icon: <FileText size={12} /> };
        return (
          <div key={art.id} className="rounded-lg border bg-background p-2.5 shadow-sm">
            <div className="mb-1.5 flex items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                {meta.icon}
                {meta.label}
              </span>
              <span className="text-xs font-semibold">{art.title}</span>
            </div>
            {art.description && (
              <p className="mb-1.5 text-[11px] text-muted-foreground">{art.description}</p>
            )}
            <ArtifactBody art={art} onSubmit={onSubmit} />
          </div>
        );
      })}
    </div>
  );
}
