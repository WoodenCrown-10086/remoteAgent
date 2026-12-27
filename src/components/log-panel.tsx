'use client';

import { useEffect, useRef, useState } from 'react';
import { TerminalSquare, Server, Trash2, Bug } from 'lucide-react';

interface ModelLog {
  time: string;
  text: string;
  type: 'info' | 'tool' | 'error';
}

interface ServerLog {
  id: number;
  timestamp: string;
  level: 'debug' | 'info' | 'warn' | 'error';
  message: string;
  module?: string;
  method?: string;
  location?: string;
}

const levelClass: Record<ServerLog['level'], string> = {
  debug: 'is-debug',
  info: 'is-info',
  warn: 'is-warn',
  error: 'is-error',
};

function mergeLogs(prev: ServerLog[], incoming: ServerLog[]): ServerLog[] {
  if (incoming.length === 0) return prev;
  const seen = new Set(prev.map((e) => e.id));
  const merged = [...prev];
  for (const entry of incoming) {
    if (!seen.has(entry.id)) {
      merged.push(entry);
      seen.add(entry.id);
    }
  }
  return merged.slice(-500);
}

/**
 * 运行日志 · PRISM VEIL 烟红酒色观测面
 * 拉取、SSE、自动滚动、清空系统日志的逻辑保持原样。
 */
export default function LogPanel({ modelLogs }: { modelLogs: ModelLog[] }) {
  const [serverLogs, setServerLogs] = useState<ServerLog[]>([]);
  const [sysConnected, setSysConnected] = useState(false);
  const sysRef = useRef<HTMLDivElement>(null);
  const modelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let es: EventSource | null = null;
    let cancelled = false;

    fetch('/api/logs')
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled) {
          const history = (d.logs || []) as ServerLog[];
          setServerLogs((prev) => mergeLogs(prev, history));
        }
      })
      .catch(() => {});

    es = new EventSource('/api/logs/stream');
    es.onopen = () => setSysConnected(true);
    es.onmessage = (e) => {
      try {
        const entry = JSON.parse(e.data) as ServerLog;
        setServerLogs((prev) => mergeLogs(prev, [entry]));
      } catch {
        // 忽略非 JSON（心跳注释行）
      }
    };
    es.onerror = () => {
      setSysConnected(false);
      // EventSource 自动重连
    };

    return () => {
      cancelled = true;
      es?.close();
    };
  }, []);

  useEffect(() => {
    sysRef.current?.scrollTo(0, sysRef.current.scrollHeight);
  }, [serverLogs]);
  useEffect(() => {
    modelRef.current?.scrollTo(0, modelRef.current.scrollHeight);
  }, [modelLogs]);

  const clearSys = () => setServerLogs([]);

  return (
    <div className="v-log-panel">
      {/* 模型执行日志 */}
      <section className="v-log-stream" aria-label="模型执行日志">
        <div className="v-log-head">
          <TerminalSquare size={13} aria-hidden="true" />
          <span>模型执行日志</span>
          <span className="v-log-count">{modelLogs.length} 条</span>
        </div>
        <div ref={modelRef} className="v-log-body" tabIndex={0}>
          {modelLogs.length === 0 ? (
            <p className="v-log-empty">等待事件…</p>
          ) : (
            modelLogs.map((entry, i) => (
              <div
                key={i}
                className={`v-log-row ${
                  entry.type === 'error' ? 'is-error' : entry.type === 'tool' ? 'is-tool' : ''
                }`}
              >
                <span className="v-log-time">{entry.time}</span>
                <div className="v-log-text">{entry.text}</div>
              </div>
            ))
          )}
        </div>
      </section>

      {/* 系统日志 */}
      <section className="v-log-stream" aria-label="系统日志">
        <div className="v-log-head">
          <Server size={13} aria-hidden="true" />
          <span>系统日志</span>
          <span
            className={`v-log-live ${sysConnected ? '' : 'is-off'}`}
            title={sysConnected ? '实时连接中' : '连接断开（自动重连）'}
          >
            <i aria-hidden="true" />
            {sysConnected ? '实时' : '离线'}
          </span>
          <button
            type="button"
            onClick={clearSys}
            className="v-log-clear"
            title="清空系统日志"
            aria-label="清空系统日志"
          >
            <Trash2 size={11} />
          </button>
        </div>
        <div ref={sysRef} className="v-log-body" tabIndex={0}>
          {serverLogs.length === 0 ? (
            <p className="v-log-empty">等待系统日志…</p>
          ) : (
            serverLogs.map((entry) => (
              <div key={entry.id} className={`v-log-row ${levelClass[entry.level] || 'is-info'}`}>
                <span className="v-log-time">
                  {new Date(entry.timestamp).toLocaleTimeString()}
                </span>
                <div className="v-log-text">
                  <span className="v-log-level">{entry.level}</span>
                  {entry.message}
                  {(entry.module || entry.location) && (
                    <div className="v-log-meta">
                      <Bug size={9} aria-hidden="true" />
                      {entry.module}
                      {entry.method ? ` → ${entry.method}` : ''}
                      {entry.location ? `  @ ${entry.location}` : ''}
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      <div className="v-log-foot">
        <i aria-hidden="true" />
        事件按发生顺序汇入同一条时间线，可向上滚动回看
      </div>
    </div>
  );
}
