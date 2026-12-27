'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { apiFetch } from '@/lib/api';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { X, Folder, FolderOpen, File, RefreshCw, Globe, Terminal, ChevronRight, ChevronDown, Loader2, ExternalLink } from 'lucide-react';

// ── 类型 ──

interface FileNode {
  name: string;
  path: string;
  isDir: boolean;
  children?: FileNode[];
}

interface TerminalEntry {
  time: string;
  text: string;
  type: 'stdout' | 'stderr' | 'info';
}

// ── 文件树节点 ──

function TreeNode({
  node,
  depth,
  selectedPath,
  onSelect,
  onToggle,
  expanded,
}: {
  node: FileNode;
  depth: number;
  selectedPath: string | null;
  onSelect: (path: string) => void;
  onToggle: (path: string) => void;
  expanded: boolean;
}) {
  const isSelected = selectedPath === node.path;
  const padLeft = depth * 16;

  return (
    <div>
      <div
        role="button"
        tabIndex={0}
        title={node.name}
        className={`v-file-tree-row ${node.isDir ? 'is-dir' : ''} ${isSelected ? 'is-selected' : ''}`}
        style={{ paddingLeft: 8 + padLeft }}
        onClick={() => {
          if (node.isDir) {
            onToggle(node.path);
          } else {
            onSelect(node.path);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            if (node.isDir) onToggle(node.path);
            else onSelect(node.path);
          }
        }}
      >
        {node.isDir ? (
          <>
            <span className="shrink-0">
              {expanded ? (
                <ChevronDown size={12} />
              ) : (
                <ChevronRight size={12} />
              )}
            </span>
            {expanded ? (
              <FolderOpen size={13} className="v-folder-ico shrink-0" />
            ) : (
              <Folder size={13} className="v-folder-ico shrink-0" />
            )}
          </>
        ) : (
          <File size={13} className="shrink-0" />
        )}
        <span className="v-file-tree-name">{node.name}</span>
      </div>
      {node.isDir && expanded && node.children && (
        <div>
          {node.children.map((child) => (
            <TreeNode
              key={child.path}
              node={child}
              depth={depth + 1}
              selectedPath={selectedPath}
              onSelect={onSelect}
              onToggle={onToggle}
              expanded={false}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ── 主组件 ──

export default function SandboxPanel({
  sandboxId,
  terminalLines = [],
  onSandboxExpired,
}: {
  sandboxId: string | null;
  terminalLines?: TerminalEntry[];
  onSandboxExpired?: () => void;
}) {
  const [activeTab, setActiveTab] = useState<'files' | 'preview' | 'terminal'>('files');
  const [sandboxExpired, setSandboxExpired] = useState(false);
  // 用 ref 保存过期回调，避免流式更新时父组件内联函数变化导致 effect 重跑
  const expiredRef = useRef(onSandboxExpired);
  useEffect(() => {
    expiredRef.current = onSandboxExpired;
  }, [onSandboxExpired]);

  // 文件浏览状态
  const [fileTree, setFileTree] = useState<FileNode[]>([]);
  const [fileLoading, setFileLoading] = useState(false);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState<string | null>(null);
  const [fileContentLoading, setFileContentLoading] = useState(false);
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(new Set());

  // 端口预览状态
  const [previewPort, setPreviewPort] = useState('3000');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [hostLoading, setHostLoading] = useState(false);
  const [hostError, setHostError] = useState<string | null>(null);
  const [portListening, setPortListening] = useState<boolean | null>(null);
  const [portProcess, setPortProcess] = useState<string>('');
  const [iframeKey, setIframeKey] = useState(0);

  // 终端输出由父组件传入

  // ── 文件树加载 ──
  useEffect(() => {
    if (!sandboxId || activeTab !== 'files') return;

    let cancelled = false;

    (async () => {
      setFileLoading(true);
      try {
        const res = await apiFetch(
          `/api/sandbox?action=files&sandboxId=${sandboxId}&dir=/home/user`,
        );
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (body.expired || res.status === 410) {
            if (!cancelled) {
              setSandboxExpired(true);
              expiredRef.current?.();
            }
            return;
          }
          throw new Error(body.error || `HTTP ${res.status}`);
        }
        if (!cancelled) setFileTree(body.tree || []);
      } catch (err: unknown) {
        if (!cancelled) console.error('加载文件树失败:', err);
      } finally {
        if (!cancelled) setFileLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [sandboxId, activeTab]);

  // ── 文件内容加载 ──
  const loadFileContent = useCallback(
    async (path: string) => {
      if (!sandboxId) return;
      setFileContentLoading(true);
      setSelectedPath(path);
      try {
        const res = await apiFetch(
          `/api/sandbox?action=read&sandboxId=${sandboxId}&path=${encodeURIComponent(path)}`,
        );
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.error || `HTTP ${res.status}`);
        }
        const data = await res.json();
        setFileContent(data.content ?? '(空文件)');
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : '未知错误';
        setFileContent(`读取失败: ${msg}`);
      } finally {
        setFileContentLoading(false);
      }
    },
    [sandboxId],
  );

  // ── 端口预览 ──
  const loadHost = useCallback(async () => {
    if (!sandboxId) return;
    setHostLoading(true);
    setHostError(null);
    try {
      const port = parseInt(previewPort, 10);
      if (isNaN(port) || port < 1 || port > 65535) {
        setHostError('无效端口号');
        setHostLoading(false);
        return;
      }
      const res = await apiFetch(
        `/api/sandbox?action=host&sandboxId=${sandboxId}&port=${port}`,
      );
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || `HTTP ${res.status}`);
      }
      const data = await res.json();
      const rawHost: string = data.host || '';
      const url = rawHost.startsWith('http') ? rawHost : `https://${rawHost}`;
      setPreviewUrl(url);
      setPortListening(data.listening);
      setPortProcess(data.processInfo || '');
      setIframeKey((k) => k + 1);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '未知错误';
      setHostError(msg);
      setPreviewUrl(null);
    } finally {
      setHostLoading(false);
    }
  }, [sandboxId, previewPort]);

  // ── 目录展开/折叠 ──
  const toggleDir = useCallback((path: string) => {
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  }, []);

  // ── 沙箱已过期（被 e2b 回收） ──
  if (sandboxExpired) {
    return (
      <div className="v-ins-empty">
        <span className="v-empty-icon" aria-hidden="true"><X size={18} /></span>
        <b>沙箱已过期</b>
        <p>该沙箱因长时间未使用已被回收。<br />请重新发送任务以创建新沙箱。</p>
      </div>
    );
  }

  // ── 无沙箱状态 ──
  if (!sandboxId) {
    return (
      <div className="v-ins-empty">
        <span className="v-empty-icon" aria-hidden="true"><Terminal size={18} /></span>
        <b>等待 Agent 启动沙箱…</b>
        <p>任务运行后，文件、端口预览与命令输出会出现在这里。</p>
      </div>
    );
  }

  return (
    <div className="v-sandbox">
      <Tabs
        value={activeTab}
        onValueChange={(v) =>
          setActiveTab((v as 'files' | 'preview' | 'terminal') || 'files')
        }
        className="flex h-full flex-col gap-0"
      >
        <TabsList variant="line" className="v-ins-tabs">
          <TabsTrigger value="files">
            <Folder size={14} /> 文件
          </TabsTrigger>
          <TabsTrigger value="preview">
            <Globe size={14} /> 预览
          </TabsTrigger>
          <TabsTrigger value="terminal">
            <Terminal size={14} /> 终端
          </TabsTrigger>
          <span className="v-tabs-note">3 / 3</span>
        </TabsList>

        {/* 文件浏览器 */}
        <TabsContent value="files" className="min-h-0 flex-1">
          <div className="flex h-full min-h-0 flex-col">
            <div className="v-sandbox-toolbar">
              <span className="v-path" title="/home/user">/home/user</span>
              <div className="v-toolbar-right">
                <button
                  type="button"
                  onClick={() => {
                    // 强制重新加载：通过切换 tab 再切回来
                    setFileTree([]);
                    setFileLoading(true);
                    apiFetch(`/api/sandbox?action=files&sandboxId=${sandboxId}&dir=/home/user`)
                      .then((r) => r.json())
                      .then((d) => setFileTree(d.tree || []))
                      .catch(console.error)
                      .finally(() => setFileLoading(false));
                  }}
                  disabled={fileLoading}
                  className="v-refresh-btn"
                  title="刷新文件树"
                  aria-label="刷新文件树"
                >
                  <RefreshCw
                    size={12}
                    className={fileLoading ? 'animate-spin' : ''}
                  />
                </button>
              </div>
            </div>

            <div className="v-file-browser">
              {/* 文件树 */}
              <div className="v-file-tree" tabIndex={0} aria-label="沙箱文件树">
                {fileLoading ? (
                  <div className="v-code-empty" style={{ minHeight: 180 }}>
                    <Loader2 size={16} className="animate-spin" />
                  </div>
                ) : fileTree.length === 0 ? (
                  <div className="v-code-empty">沙箱中暂无文件</div>
                ) : (
                  fileTree.map((node) => (
                    <TreeNode
                      key={node.path}
                      node={node}
                      depth={0}
                      selectedPath={selectedPath}
                      onSelect={loadFileContent}
                      onToggle={toggleDir}
                      expanded={expandedDirs.has(node.path)}
                    />
                  ))
                )}
              </div>

              {/* 文件内容预览 */}
              <div className="v-file-preview">
                <div className="v-code-head">
                  <File size={12} aria-hidden="true" />
                  <span className="v-path" title={selectedPath || undefined}>
                    {selectedPath || '选择文件'}
                  </span>
                  {selectedPath && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedPath(null);
                        setFileContent(null);
                      }}
                      title="关闭文件预览"
                      aria-label="关闭文件预览"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
                <div className="v-code-content" tabIndex={0}>
                  {fileContentLoading ? (
                    <div className="v-code-empty" style={{ minHeight: 180 }}>
                      <Loader2 size={16} className="animate-spin" />
                    </div>
                  ) : fileContent !== null ? (
                    <pre style={{ margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', font: 'inherit' }}>
                      {fileContent}
                    </pre>
                  ) : (
                    <div className="v-code-empty">点击左侧文件查看内容</div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </TabsContent>

        {/* 端口预览 */}
        <TabsContent value="preview" className="min-h-0 flex-1">
          <div className="flex h-full min-h-0 flex-col">
            <div className="v-port-bar">
              <label htmlFor="prism-sandbox-port">端口</label>
              <input
                id="prism-sandbox-port"
                type="number"
                value={previewPort}
                onChange={(e) => setPreviewPort(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && loadHost()}
                placeholder="3000"
                min={1}
                max={65535}
              />
              <button
                type="button"
                onClick={loadHost}
                disabled={hostLoading}
                className="v-btn v-btn-primary v-btn-xs"
              >
                {hostLoading ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : (
                  <Globe size={12} />
                )}
                连接
              </button>
              {portListening !== null && (
                <span className={`v-port-status ${portListening ? 'is-ok' : 'is-warn'}`}>
                  <i aria-hidden="true" />
                  {portListening ? `端口 ${previewPort} 已监听` : `端口 ${previewPort} 未监听`}
                </span>
              )}
              {previewUrl && (
                <a
                  href={previewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="v-port-open"
                >
                  <ExternalLink size={12} />
                  新窗口打开
                </a>
              )}
            </div>

            <div className="v-preview-body">
              {hostError && (
                <div className="v-preview-overlay">
                  <div className="v-preview-copy">
                    <span className="v-preview-icon" aria-hidden="true"><Globe size={19} /></span>
                    <b className="is-error">连接失败</b>
                    <p>{hostError}</p>
                  </div>
                </div>
              )}
              {portListening === false && !hostError && (
                <div className="v-preview-overlay">
                  <div className="v-preview-copy">
                    <span className="v-preview-icon" aria-hidden="true"><Globe size={19} /></span>
                    <b className="is-warn">端口 {previewPort} 没有服务在监听</b>
                    <p>请确认 Agent 已在该端口启动了服务。可在终端 Tab 查看 Agent 的命令输出。</p>
                    {portProcess && <p className="v-preview-proc">{portProcess}</p>}
                  </div>
                </div>
              )}
              {previewUrl ? (
                <iframe
                  key={iframeKey}
                  src={previewUrl}
                  className="w-full h-full border-0"
                  sandbox="allow-scripts allow-same-origin allow-forms"
                  title="沙箱预览"
                />
              ) : !hostError ? (
                <div className="v-preview-overlay is-idle">
                  <div className="v-preview-copy">
                    <span className="v-preview-icon" aria-hidden="true"><Globe size={19} /></span>
                    <b>输入端口号并点击“连接”</b>
                    <p>沙箱内运行的服务可通过 e2b 公网 URL 访问。</p>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </TabsContent>

        {/* 终端输出 */}
        <TabsContent value="terminal" className="min-h-0 flex-1">
          <div className="v-terminal-embed">
            <div className="v-terminal-embed-head">
              <i />
              <i />
              <i />
              <span>命令执行输出</span>
              <strong>{terminalLines.length} 条</strong>
            </div>
            <div className="v-terminal-embed-body" tabIndex={0} aria-label="命令执行输出">
              {terminalLines.length === 0 ? (
                <p className="v-term-empty">Agent 执行命令的输出将显示在这里</p>
              ) : (
                terminalLines.map((entry, i) => (
                  <div
                    key={i}
                    className={`v-term-row is-${entry.type === 'stderr' ? 'stderr' : entry.type === 'stdout' ? 'stdout' : 'info'}`}
                  >
                    <span className="v-term-time">{entry.time}</span>
                    <span className="v-term-text">{entry.text}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
