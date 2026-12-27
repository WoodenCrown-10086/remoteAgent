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
    return <pre className="v-artifact-pre">{JSON.stringify(art.payload, null, 2)}</pre>;
  }
  return (
    <div>
      <div className="v-table-scroll">
        <table className="v-table-el">
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c.key} title={c.label}>{c.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {columns.map((c) => {
                  const value =
                    r[c.key] === null || r[c.key] === undefined || r[c.key] === ''
                      ? '—'
                      : String(r[c.key]);
                  return <td key={c.key} title={value}>{value}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="v-folio-foot">
        <span className="v-folio-count">共 {rows.length} 行 · {columns.length} 列</span>
        {caption && <span className="v-caption">{caption}</span>}
        <button
          type="button"
          onClick={() => downloadCsv(art.title, columns, rows)}
          className="v-text-action"
          title="下载 CSV"
        >
          <Download size={12} /> CSV
        </button>
      </div>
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
    return <pre className="v-artifact-pre">{JSON.stringify(art.payload, null, 2)}</pre>;
  }

  return (
    <form
      className="v-artifact-form"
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
          <div key={f.name} className="v-field-group">
            <label htmlFor={id} className="v-field-label">
              {label}
              {f.required && <span style={{ color: 'var(--v-rose-ink)' }}> *</span>}
            </label>
            {f.type === 'textarea' ? (
              <textarea
                id={id}
                required={f.required}
                placeholder={f.placeholder}
                value={values[f.name] ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
                className="v-textarea"
                style={{ minHeight: 70 }}
              />
            ) : f.type === 'select' ? (
              <div className="v-select-wrap">
                <select
                  id={id}
                  required={f.required}
                  value={values[f.name] ?? ''}
                  onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
                  className="v-select"
                >
                  <option value="">请选择…</option>
                  {(f.options || []).map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
              </div>
            ) : f.type === 'checkbox' ? (
              <input
                id={id}
                type="checkbox"
                checked={!!values[f.name]}
                onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.checked }))}
                className="v-switch"
              />
            ) : (
              <div className="v-input-wrap">
                <input
                  id={id}
                  type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'}
                  required={f.required}
                  placeholder={f.placeholder}
                  value={values[f.name] ?? ''}
                  onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
                  className="v-input v-input-ui"
                />
              </div>
            )}
          </div>
        );
      })}
      <div className="v-artifact-form-actions">
        <button
          type="submit"
          disabled={!onSubmit}
          className="v-btn v-btn-primary v-btn-sm"
        >
          {art.payload?.submitLabel || '提交'}
        </button>
        {submitted && <span className="v-artifact-submitted">已提交给 Agent</span>}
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
        <pre className="v-artifact-markdown">
          {art.payload?.markdown || art.payload?.text || JSON.stringify(art.payload)}
        </pre>
      );
    case 'links': {
      const links = Array.isArray(art.payload?.links) ? art.payload.links : [];
      if (links.length === 0) {
        return <p className="v-field-hint">暂无来源链接。</p>;
      }
      return (
        <ul className="v-artifact-links">
          {links.map((l: any, i: number) => (
            <li key={i} className="v-artifact-link-item">
              <a href={l.url} target="_blank" rel="noreferrer" title={l.title || l.url}>
                {l.title || l.url}
              </a>
              {l.desc && <span>— {l.desc}</span>}
            </li>
          ))}
        </ul>
      );
    }
    case 'kv': {
      const items = Array.isArray(art.payload?.items) ? art.payload.items : [];
      return (
        <dl className="v-artifact-kv">
          {items.map((it: any, i: number) => (
            <div key={i} style={{ display: 'contents' }}>
              <dt>{it.label}</dt>
              <dd>{String(it.value)}</dd>
            </div>
          ))}
        </dl>
      );
    }
    default:
      return <pre className="v-artifact-pre">{JSON.stringify(art.payload, null, 2)}</pre>;
  }
}

export default function ArtifactView({ artifacts, onSubmit }: Props) {
  if (!artifacts || artifacts.length === 0) return null;
  return (
    <div className="v-artifacts-stack">
      {artifacts.map((art) => {
        const meta = KIND_META[art.kind] || { label: art.kind, icon: <FileText size={12} /> };
        return (
          <article key={art.id} className="v-folio">
            <div className="v-folio-head">
              <span className="v-folio-kind">
                {meta.icon}
                {meta.label}
              </span>
              <div className="v-folio-title-wrap">
                <span className="v-folio-title" title={art.title}>{art.title}</span>
                {art.description && <p className="v-folio-desc">{art.description}</p>}
              </div>
            </div>
            <div className="v-folio-body">
              <ArtifactBody art={art} onSubmit={onSubmit} />
            </div>
          </article>
        );
      })}
    </div>
  );
}
