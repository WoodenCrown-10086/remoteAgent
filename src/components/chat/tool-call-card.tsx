'use client';

import { useState } from 'react';
import {
  TerminalSquare,
  FilePenLine,
  Wrench,
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  XCircle,
  Loader2,
  ArrowUpRight,
} from 'lucide-react';

// ── 类型（接口不变） ──

export interface FileChange {
  path: string;
  additions?: number;
  deletions?: number;
}

export interface ToolCallCardProps {
  kind: 'command' | 'file' | 'generic';
  title?: string;
  command?: string;
  files?: FileChange[];
  toolName?: string;
  status?: 'success' | 'error' | 'running';
  args?: Record<string, unknown>;
  resultSummary?: string;
  imageUrl?: string;
}

const KIND_ICON = {
  command: TerminalSquare,
  file: FilePenLine,
  generic: Wrench,
};

const STATUS_LABEL: Record<NonNullable<ToolCallCardProps['status']>, string> = {
  running: '运行中',
  error: '未通过',
  success: '完成',
};

/**
 * 工具调用台账行 · PRISM VEIL
 * 把原先的 Slate 小卡片改成发丝线分组的一行台账；展开/收起与全部 props 行为不变。
 * 标题与命令摘要均截断单行，完整内容通过 title 与展开区查看，防止长路径/长命令撑破布局。
 */
export default function ToolCallCard({
  kind = 'generic',
  title,
  command,
  files = [],
  toolName,
  status = 'success',
  args,
  resultSummary,
  imageUrl,
}: ToolCallCardProps) {
  const [open, setOpen] = useState(false);
  const Icon = KIND_ICON[kind] || Wrench;

  const fileCount = kind === 'file' ? files.length : 0;
  const additions = kind === 'file' ? files.reduce((s, f) => s + (f.additions || 0), 0) : 0;
  const deletions = kind === 'file' ? files.reduce((s, f) => s + (f.deletions || 0), 0) : 0;

  const resolvedTitle =
    title ||
    (kind === 'command'
      ? '命令已执行'
      : kind === 'file'
        ? `${fileCount} 个文件已更改`
        : toolName || '工具调用');

  return (
    <div className={`v-tool-row is-${status}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="v-tool-summary"
      >
        <span className="v-tool-chev" aria-hidden="true">
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </span>
        <span className="v-tool-ico" aria-hidden="true">
          <Icon size={14} />
        </span>

        <span className="v-tool-main">
          <span className="v-tool-title" title={resolvedTitle}>{resolvedTitle}</span>
          {kind === 'command' && command ? (
            <code className="v-tool-code" title={command}>{command}</code>
          ) : kind === 'file' && fileCount > 0 ? (
            <span className="v-tool-sub">
              <span className="v-diff-add">+{additions}</span>
              <span className="v-diff-del">-{deletions}</span>
              <span className="v-tool-code" title={files[0]?.path}>
                {files[0]?.path}{fileCount > 1 ? `  +${fileCount - 1} 个` : ''}
              </span>
            </span>
          ) : kind === 'generic' && toolName ? (
            <span className="v-tool-sub is-ellipsis" title={toolName}>{toolName}</span>
          ) : null}
        </span>

        <span className="v-tool-status">
          {status === 'running' ? (
            <Loader2 size={12} aria-hidden="true" />
          ) : status === 'error' ? (
            <XCircle size={12} aria-hidden="true" />
          ) : (
            <CheckCircle2 size={12} aria-hidden="true" />
          )}
          {STATUS_LABEL[status] || STATUS_LABEL.success}
        </span>
      </button>

      {open && kind === 'file' && files.length > 0 && (
        <div className="v-tool-details">
          {files.map((f, i) => (
            <div key={i} className="v-tool-detail-file">
              <span className="path" title={f.path}>{f.path}</span>
              <span className="v-diff-add">+{f.additions || 0}</span>
              <span className="v-diff-del">-{f.deletions || 0}</span>
            </div>
          ))}
        </div>
      )}

      {open && (args || resultSummary || imageUrl) && (
        <div className="v-tool-details">
          {resultSummary && (
            <p className="v-tool-result-text" style={{ paddingTop: 0 }}>{resultSummary}</p>
          )}
          {imageUrl && (
            <a href={imageUrl} target="_blank" rel="noreferrer" className="v-tool-image">
              <img src={imageUrl} alt="工具执行截图" />
              <span className="v-tool-image-label">
                查看大图 <ArrowUpRight size={12} />
              </span>
            </a>
          )}
          {args && Object.keys(args).length > 0 && (
            <pre className="v-tool-json">{JSON.stringify(args, null, 2)}</pre>
          )}
        </div>
      )}
    </div>
  );
}
