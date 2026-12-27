'use client';

import { useEffect, useState } from 'react';
import {
  MessageSquare,
  Plus,
  Trash2,
  ChevronLeft,
  Loader2,
  Search,
  X,
  ArrowUpRight,
} from 'lucide-react';

interface SessionItem {
  id: string;
  title: string;
  status: string;
  taskStatus?: string | null;
  updatedAt: string;
}

interface Props {
  currentSessionId: string | null;
  onSelect: (session: SessionItem) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  collapsed: boolean;
  onToggle: () => void;
  refreshKey: number;
  /** 展示用：工作线的底部运行环境状态；不影响会话逻辑。 */
  sandboxId?: string | null;
}

function shortUpdated(updatedAt: string): string {
  const d = new Date(updatedAt);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  }
  return d.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
}

/**
 * 左侧工作线 · PRISM VEIL 暮色折光
 * 仅重构信息层级与样式；会话加载、选择、新建、删除均沿用原逻辑。
 */
export default function SessionSidebar({
  currentSessionId,
  onSelect,
  onNew,
  onDelete,
  collapsed,
  onToggle,
  refreshKey,
  sandboxId,
}: Props) {
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');

  const loadSessions = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/sessions');
      if (res.ok) {
        const data = await res.json();
        setSessions(data);
      }
    } catch (e) {
      console.error('加载会话列表失败', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const t = setTimeout(() => loadSessions(), 0);
    return () => clearTimeout(t);
  }, [refreshKey]);

  useEffect(() => {
    if (currentSessionId || refreshKey > 0) {
      const t = setTimeout(() => loadSessions(), 0);
      return () => clearTimeout(t);
    }
  }, [currentSessionId, refreshKey]);

  if (collapsed) {
    return (
      <aside className="v-side is-collapsed" aria-label="会话工作线（已收起）">
        <span className="v-collapsed-mark" aria-hidden="true">P</span>
        <button
          type="button"
          onClick={onToggle}
          className="v-collapsed-btn"
          title="展开会话列表"
          aria-label="展开会话列表"
        >
          <ChevronLeft size={16} className="rotate-180" />
        </button>
        <button
          type="button"
          onClick={onNew}
          className="v-collapsed-btn is-accent"
          title="新建会话"
          aria-label="新建会话"
        >
          <Plus size={16} />
        </button>
        <span className="v-collapsed-divider" aria-hidden="true" />
        <div className="v-collapsed-statuses" aria-label="最近会话状态">
          {sessions.slice(0, 5).map((s) => (
            <span
              key={s.id}
              className={
                s.taskStatus === 'running'
                  ? ''
                  : s.taskStatus === 'failed'
                    ? 'is-failed'
                    : 'is-idle'
              }
              title={`${s.title}${s.taskStatus === 'running' ? ' · 运行中' : s.taskStatus === 'failed' ? ' · 失败' : ''}`}
            />
          ))}
        </div>
        <span className="v-collapsed-avatar" title="本地工作区" aria-hidden="true">P</span>
      </aside>
    );
  }

  const q = query.trim().toLowerCase();
  const filtered = q
    ? sessions.filter((s) => s.title.toLowerCase().includes(q))
    : sessions;
  const runningCount = sessions.filter((s) => s.taskStatus === 'running').length;
  const idShort = sandboxId ? sandboxId.slice(0, 12) : '';

  return (
    <>
      <button
        type="button"
        className="v-side-scrim"
        aria-label="收起会话列表"
        onClick={onToggle}
      />
      <aside className="v-side" aria-label="会话工作线">
        <div className="v-brand">
          <div className="v-brand-mark" aria-hidden="true">P</div>
          <div className="v-brand-copy">
            <strong>Coding Agent</strong>
            <small>PRISM VEIL · 暮色折光</small>
          </div>
          <button
            type="button"
            onClick={onToggle}
            className="v-icon-btn v-collapse-btn"
            title="收起会话列表"
            aria-label="收起会话列表"
          >
            <ChevronLeft size={15} />
          </button>
        </div>

        <div className="v-side-heading">
          <span className="v-eyebrow">THREADS / 会话</span>
          <h1>你的工作线</h1>
          <p>每一次运行，都留在同一束光里。</p>
        </div>

        <button type="button" className="v-new-thread" onClick={onNew} aria-label="开始一个新任务">
          <span className="plus-disc" aria-hidden="true"><Plus size={14} /></span>
          <span className="v-label">开始一个新任务</span>
          <span className="v-session-dot" aria-hidden="true" />
        </button>

        <div className="v-side-search">
          <Search size={15} aria-hidden="true" />
          <input
            type="text"
            value={query}
            maxLength={80}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索会话"
            aria-label="搜索会话"
          />
          {query ? (
            <button
              type="button"
              className="v-side-search-clear"
              onClick={() => setQuery('')}
              aria-label="清空会话搜索"
              title="清空"
            >
              <X size={12} />
            </button>
          ) : null}
        </div>

        <div className="v-session-scroll">
          <div className="v-session-group-label">
            <span>{q ? '搜索结果 · FILTER' : '最近会话 · THREADS'}</span>
            <span>{String(filtered.length).padStart(2, '0')} / {String(sessions.length).padStart(2, '0')}</span>
          </div>

          {loading ? (
            <div className="v-side-empty flex items-center justify-center gap-2">
              <Loader2 size={14} className="animate-spin" />
              <span>载入会话…</span>
            </div>
          ) : filtered.length === 0 ? (
            <div className="v-side-empty">
              {q ? '没有匹配的会话，试试更短的关键词。' : '还没有会话，从一个新任务开始。'}
            </div>
          ) : (
            <div className="v-session-list">
              {filtered.map((s) => {
                const isActive = s.id === currentSessionId;
                const isRunning = s.taskStatus === 'running';
                const isFailed = s.taskStatus === 'failed';
                const statusClass = isRunning
                  ? 'is-running'
                  : isFailed
                    ? 'is-failed'
                    : s.taskStatus === 'completed'
                      ? ''
                      : 'is-idle';
                const meta = isRunning
                  ? '运行中'
                  : isFailed
                    ? '需要处理'
                    : s.taskStatus === 'completed'
                      ? '已完成'
                      : shortUpdated(s.updatedAt);
                return (
                  <div
                    key={s.id}
                    role="button"
                    tabIndex={0}
                    title={s.title}
                    aria-current={isActive ? 'true' : undefined}
                    onClick={() => onSelect(s)}
                    onKeyDown={(e) => {
                      if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault();
                        onSelect(s);
                      }
                    }}
                    className={`v-session ${isActive ? 'is-active' : ''} ${statusClass}`}
                  >
                    <span className="v-session-glyph" aria-hidden="true">
                      <MessageSquare size={14} />
                    </span>
                    <span className="v-session-copy">
                      <span className="v-session-title">{s.title}</span>
                      <span className="v-session-meta">
                        <i className="v-session-dot" aria-hidden="true" />
                        {meta}
                        {isRunning ? ' · 正在执行' : ''}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (confirm('删除此会话？')) onDelete(s.id);
                      }}
                      className="v-session-del"
                      title="删除此会话"
                      aria-label={`删除会话 ${s.title}`}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="v-side-foot">
          <div className="v-side-health">
            <i className={`v-live-dot ${sandboxId ? '' : 'is-off'}`} aria-hidden="true" />
            <span>沙箱 {sandboxId ? '在线' : '待命'}</span>
            <span className="v-id" title={sandboxId || '尚未创建沙箱'}>{idShort || '尚未创建'}</span>
          </div>
          <div className="v-side-foot-row">
            <a className="v-side-link" href="/admin" title="Agent Platform 管理台">
              管理台 <ArrowUpRight size={12} />
            </a>
            <span className="v-side-avatar" title="本地工作区" aria-label="本地工作区">P</span>
          </div>
          {runningCount > 0 ? (
            <span className="sr-only">{runningCount} 个会话正在运行</span>
          ) : null}
        </div>
      </aside>
    </>
  );
}
