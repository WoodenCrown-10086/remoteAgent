'use client';
import { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from 'react';
import { Virtuoso, VirtuosoHandle } from 'react-virtuoso';
import SandboxPanel from '@/components/sandbox-panel';
import SessionSidebar from '@/components/session-sidebar';
import ApiKeySettings, { type QQBotConfig } from '@/components/api-key-settings';
import LogPanel from '@/components/log-panel';
import RightStatusBar, { PanelKey } from '@/components/right-status-bar';
import MessageCard from '@/components/chat/message-card';
import ChatInput from '@/components/chat-input';
import SkillsPanel from '@/components/skills-panel';
import InterviewSettings from '@/components/interview-settings';
import type { MessageCardItem } from '@/components/chat/message-card';
import type { ToolCallCardProps } from '@/components/chat/tool-call-card';
import AgentStatusBar, { AgentStatus, AgentPhase, PHASE_LABEL } from '@/components/agent-status-bar';
import ArtifactView, { type ArtifactRecord } from '@/components/artifact-view';
import PrismVeilArt from '@/components/prism-veil-art';
import { apiFetch } from '@/lib/api';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  Info,
  Loader2,
  Menu,
  MessageCircle,
  X,
} from 'lucide-react';

// ── 类型 ──

interface LogEntry {
  time: string;
  text: string;
  type: 'info' | 'tool' | 'error';
}

interface TerminalLine {
  time: string;
  text: string;
  type: 'stdout' | 'stderr' | 'info';
}

interface ActivityEntry {
  time: string;
  sequence?: number;
  type: 'user' | 'text' | 'reasoning' | 'tool_call' | 'tool_result' | 'tool_error' | 'step' | 'step_finish' | 'done' | 'error';
  content?: string;
  toolName?: string;
  toolArgs?: Record<string, unknown>;
  toolResult?: unknown;
  stepIndex?: number;
  finishReason?: string;
  error?: string;
}

interface ChatBubble {
  role: 'user' | 'assistant';
  time: string;
  items: MessageCardItem[];
}

interface VirtuosoItem {
  type: 'bubble' | 'loading' | 'done';
  bubble?: ChatBubble;
  bubbleIndex?: number;
}

interface SessionItem {
  id: string;
  title: string;
  status: string;
  updatedAt: string;
}

/** 历史消息行（来自 /api/sessions/[id]/messages） */
interface HistoryMsg {
  id: string;
  role?: string;
  type: string;
  content?: string | null;
  metadata?: Record<string, unknown> | null;
  step_index?: number;
  sequence: number;
  created_at: string;
}

/** 按气泡内容粗估高度（供 Virtuoso 初始 size tree；真实测量会替换估算值） */
function estimateBubbleHeight(bubble: ChatBubble): number {
  let h = 40; // 容器 padding + 时间行
  for (const item of bubble.items) {
    if (item.type === 'text' && item.content) {
      const breaks = (item.content.match(/\n/g) || []).length;
      const lines = Math.ceil(item.content.length / 44) + breaks;
      // 合并后的大 markdown 消息可能很高，上限放宽到 600
      h += Math.min(lines * 22 + 16, 600);
    } else if (item.type === 'reasoning' && item.content) {
      h += 34; // reasoning 折叠行
    } else if (item.type === 'tool') {
      h += 64; // 工具卡片
    }
  }
  return Math.min(Math.max(h, 60), 700);
}

/** DB 消息行 → activity 条目（loadHistory / loadOlder 共用） */
function msgsToEntries(msgs: HistoryMsg[]): ActivityEntry[] {
  return msgs.map((m) => {
    // 兼容旧数据：早期版本用户消息 type 也是 'text'，靠 role 区分
    const type =
      m.role === 'user' && m.type === 'text'
        ? 'user'
        : (m.type as ActivityEntry['type']);
    return {
      time: new Date(m.created_at).toLocaleTimeString(),
      type,
      sequence: m.sequence,
      content: m.content ?? undefined,
      toolName: m.metadata?.toolName as string | undefined,
      toolArgs: m.metadata?.toolArgs as Record<string, unknown> | undefined,
      toolResult: m.metadata?.toolResult,
      stepIndex: (m.step_index ?? m.metadata?.stepIndex) as number | undefined,
      finishReason: m.metadata?.finishReason as string | undefined,
      error: m.metadata?.error as string | undefined,
    };
  });
}

const ROLE_TO_PHASE: Record<string, string> = {
  planner: 'planning',
  coder: 'coding',
  reviewer: 'reviewing',
  evaluator: 'evaluating',
};

const STARTER_PROMPTS = [
  '把这份季度销售数据整理成可下载的表格，并核对汇总数值',
  '帮我写一个简单的待办清单页面，可以添加、勾选完成和删除',
  '在沙箱里写一个 flatten 函数，并用 vitest 补充单测',
];

const PANEL_META: Record<
  PanelKey,
  { eyebrow: string; title: string; lede: string; dark?: boolean }
> = {
  sandbox: {
    eyebrow: 'INSPECTOR / SANDBOX',
    title: '运行沙箱',
    lede: '文件、实时预览与运行环境，都在这块玻璃里。',
  },
  logs: {
    eyebrow: 'INSPECTOR / OBSERVABILITY',
    title: '运行日志',
    lede: '模型事件与系统消息，按发生顺序汇入同一条时间线。',
    dark: true,
  },
  terminal: {
    eyebrow: 'INSPECTOR / TERMINAL',
    title: '终端',
    lede: 'Agent 在沙箱中执行过的命令与输出，保留现场。',
    dark: true,
  },
  apikey: {
    eyebrow: 'INSPECTOR / CONNECTIONS',
    title: '连接与密钥',
    lede: '配置模型、沙箱与 QQ 通知。密钥只保存在当前浏览器，不写入项目。',
  },
  skills: {
    eyebrow: 'INSPECTOR / SKILLS',
    title: '技能书架',
    lede: '开发规范与自定义 Skill；只在合适的时候，被 Agent 按需读取。',
  },
  interview: {
    eyebrow: 'INSPECTOR / INTERVIEW',
    title: '面试提醒',
    lede: '把面试安排，在关键时间点带回 QQ。',
  },
};

/** phase 状态丢失（比如刷新页面）时，从正在运行的子 Agent 推断当前阶段 */
function inferPhaseFromAgents(agents: AgentStatus[]): AgentPhase | null {
  const running = agents.find((a) => a.status === 'running');
  if (!running) return null;
  const p = ROLE_TO_PHASE[running.agentRole];
  return p ? { phase: p, status: 'running' } : null;
}

// ── 主组件（纯 CSR：由 page.tsx 通过 dynamic ssr:false 加载） ──

export default function AgentApp() {
  const [prompt, setPrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const [sandboxId, setSandboxId] = useState<string | null>(null);
  const [sandboxStatus, setSandboxStatus] = useState<string>('');
  const [summary, setSummary] = useState('');
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  const [terminalLines, setTerminalLines] = useState<TerminalLine[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  // reasoning 流式累积（reasoning_start → delta → end 拼成完整思考）
  const reasoningRef = useRef('');
  const virtuosoRef = useRef<VirtuosoHandle>(null);
  // 是否在聊天区底部（用户滚动离开底部时显示"回到底部"箭头）
  const [atBottom, setAtBottom] = useState(true);

  // 强制回到底部（进入会话/点击箭头；首次加载用 auto 无动画，避免跳动）
  const scrollToBottom = useCallback((smooth = true) => {
    virtuosoRef.current?.scrollToIndex({
      index: 'LAST',
      align: 'end',
      behavior: smooth ? 'smooth' : 'auto',
    });
  }, []);

  // ── 会话状态（首渲染与 SSR 一致，挂载后从 localStorage 恢复） ──
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 900px)').matches,
  );
  const [historyLoading, setHistoryLoading] = useState(false);
  const [sidebarRefreshKey, setSidebarRefreshKey] = useState(0);
  const [agentStatuses, setAgentStatuses] = useState<AgentStatus[]>([]);
  // ── 结构化交付物（表格 / 表单 / markdown …）— 后端 publish_artifact 发布，前端 ArtifactView 渲染 ──
  const [artifacts, setArtifacts] = useState<ArtifactRecord[]>([]);

  // ── 后台任务状态（断线重进后轮询；页面开着时由 SSE 的 done/error 更新） ──
  const [taskStatus, setTaskStatus] = useState<string | null>(null);
  const [currentStep, setCurrentStep] = useState<number | null>(null);
  const [phase, setPhase] = useState<AgentPhase | null>(null);

  // ── 执行模式：快速（跳过 planner 共识 / reviewer / evaluator）或完整；持久化到 localStorage ──
  const [agentMode, setAgentMode] = useState<'fast' | 'full'>(() => {
    if (typeof window === 'undefined') return 'full';
    try {
      return localStorage.getItem('agentMode') === 'fast' ? 'fast' : 'full';
    } catch {
      return 'full';
    }
  });

  // ── 后台任务状态轮询 + 增量消息拉取 ──
  // 页面开着时由 SSE 实时更新；刷新/重进后靠轮询恢复"执行中"感知：
  // - 每 3s 查任务状态（running 期间）
  // - 同时用 after 游标拉取 DB 里新增的消息，追加到聊天区（实时看到流程推进）
  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        // 并行：任务状态 + 增量消息 + 子 Agent 状态
        const [statusRes, msgRes, agentsRes] = await Promise.all([
          fetch(`/api/sessions/${sessionId}/status`),
          fetch(
            `/api/sessions/${sessionId}/messages?limit=100&after=${lastSeqRef.current}`,
          ),
          fetch(`/api/sessions/${sessionId}/agents`),
        ]);

        let taskRunning = false;
        if (statusRes.ok) {
          const data = await statusRes.json();
          if (cancelled) return;
          setTaskStatus(data.taskStatus ?? null);
          setCurrentStep(data.currentStep ?? null);
          if (data.phase) {
            setPhase({
              phase: data.phase,
              status:
                data.phaseStatus === 'failed'
                  ? 'failed'
                  : data.phaseStatus === 'passed'
                    ? 'passed'
                    : 'running',
            });
          }
          taskRunning = data.taskStatus === 'running';
        }

        // 子 Agent 状态：轮询同步（刷新后 SSE 断开时，靠这里实时恢复/更新）
        if (agentsRes.ok && !cancelled) {
          const adata = await agentsRes.json();
          const agents = (adata.agents || []) as AgentStatus[];
          if (agents.length > 0) setAgentStatuses(agents);
        }

        if (!loading && msgRes.ok && !cancelled) {
          const mdata = await msgRes.json();
          const newMsgs = (mdata.messages || []) as HistoryMsg[];
          if (newMsgs.length > 0) {
            lastSeqRef.current = Math.max(
              lastSeqRef.current,
              ...newMsgs.map((m) => m.sequence),
            );
            // 追加到 activity（增量，无重复；控制事件 type 仍会显示在时间线）
            const entries = msgsToEntries(newMsgs);
            setActivity((prev) => [...prev, ...entries]);
          }
        }

        if (taskRunning && !cancelled) {
          timer = setTimeout(poll, 3000);
        }
      } catch {
        if (!cancelled) timer = setTimeout(poll, 5000);
      }
    };
    poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [sessionId, loading]);

  // ── 历史消息分页（向上加载更早消息） ──
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasMoreHistory, setHasMoreHistory] = useState(true);
  const [firstItemIndex, setFirstItemIndex] = useState(0); // Virtuoso 无限列表虚拟索引
  const oldestSeqRef = useRef<number | null>(null); // 已加载最早消息的 sequence（游标）
  const lastSeqRef = useRef<number>(-1); // 已加载最新消息的 sequence（增量轮询游标）
  const bubbleCountRef = useRef(0); // 上一次 bubbles 数量（计算向上加载新增数）
  const firstItemBaseRef = useRef(0); // 虚拟索引基准（首次加载后固定）
  const pendingOlderRef = useRef(false); // 标记本次 bubbles 增长来自向上加载（unshift），区分追加新消息
  const [listVisible, setListVisible] = useState(true); // 默认可见；仅首次加载定位期间短暂隐藏

  // ── API Key 状态（首渲染与 SSR 一致，挂载后恢复） ──
  const [apiKey, setApiKey] = useState('');
  const [e2bApiKey, setE2bApiKey] = useState('');
  const [qqBot, setQqBot] = useState<QQBotConfig>({
    appId: '',
    appSecret: '',
    openid: '', // 接收者 openid 默认空，由用户自己绑定获取
  });
  const [showQQGuide, setShowQQGuide] = useState(false);

  // ── 挂载后从 localStorage 恢复 apiKey（setTimeout 保证 hydration 后执行，SSR 安全） ──
  useEffect(() => {
    const t = setTimeout(() => {
      const saved = localStorage.getItem('deepseekApiKey');
      if (saved) setApiKey(saved);
      const savedE2b = localStorage.getItem('e2bApiKey');
      if (savedE2b) setE2bApiKey(savedE2b);

      const savedQQAppId = localStorage.getItem('qqBotAppId');
      const savedQQSecret = localStorage.getItem('qqBotAppSecret');
      const savedQQOpenid = localStorage.getItem('qqBotOpenid');
      setQqBot({
        appId: savedQQAppId || '',
        appSecret: savedQQSecret || '',
        openid: savedQQOpenid ?? '',
      });

      // 未配置 QQ 机器人（缺 appId/appSecret）→ 弹可关闭提醒
      if (!savedQQAppId || !savedQQSecret) {
        setShowQQGuide(true);
      }
    }, 0);
    return () => clearTimeout(t);
  }, []);

  // ── 右侧抽屉面板状态 ──
  const [activePanel, setActivePanel] = useState<PanelKey | null>(null);
  const handlePanelChange = useCallback((key: PanelKey) => {
    setActivePanel((prev) => (prev === key ? null : key));
  }, []);

  // ── apiKey 变化时持久化 ──
  useEffect(() => {
    if (apiKey) localStorage.setItem('deepseekApiKey', apiKey);
    else localStorage.removeItem('deepseekApiKey');
  }, [apiKey]);

  // ── e2bApiKey 变化时持久化 ──
  useEffect(() => {
    if (e2bApiKey) localStorage.setItem('e2bApiKey', e2bApiKey);
    else localStorage.removeItem('e2bApiKey');
  }, [e2bApiKey]);

  // ── QQ 机器人配置变化时持久化 ──
  useEffect(() => {
    if (qqBot.appId) localStorage.setItem('qqBotAppId', qqBot.appId);
    else localStorage.removeItem('qqBotAppId');
    if (qqBot.appSecret) localStorage.setItem('qqBotAppSecret', qqBot.appSecret);
    else localStorage.removeItem('qqBotAppSecret');
    if (qqBot.openid) localStorage.setItem('qqBotOpenid', qqBot.openid);
    else localStorage.removeItem('qqBotOpenid');
  }, [qqBot]);

  // ── sessionId 变化时持久化到 localStorage ──
  useEffect(() => {
    if (sessionId) {
      localStorage.setItem('currentSessionId', sessionId);
    } else {
      localStorage.removeItem('currentSessionId');
    }
  }, [sessionId]);

  // ── 执行模式变化时持久化到 localStorage ──
  useEffect(() => {
    try {
      localStorage.setItem('agentMode', agentMode);
    } catch {
      /* ignore */
    }
  }, [agentMode]);

  // ── 加载历史消息（全量加载，兼容旧分片数据；不做 limit 截断，避免把一条回复切碎） ──
  const loadHistory = useCallback(async (sid: string) => {
    setHistoryLoading(true);
    try {
      const res = await fetch(`/api/sessions/${sid}/messages`);
      if (res.status === 404) {
        // 会话不存在（可能被删除/DB 重建）→ 清理失效 sessionId，友好回退
        console.warn(`[history] 会话 ${sid.slice(0, 8)} 不存在，清理本地缓存`);
        localStorage.removeItem('currentSessionId');
        setSessionId(null);
        setActivity([]);
        return;
      }
      if (!res.ok) throw new Error('加载失败');
      const data = await res.json();
      const msgs = (data.messages || []) as HistoryMsg[];

      // 增量轮询游标：已加载的最新消息 sequence（后台任务刷新页面后从此续拉）
      lastSeqRef.current =
        msgs.length > 0 ? msgs[msgs.length - 1].sequence : -1;

      // 全量数据：普通列表模式（firstItemIndex=0），无更多分页
      oldestSeqRef.current = null;
      setHasMoreHistory(false);
      bubbleCountRef.current = 0;
      firstItemBaseRef.current = 0;
      setFirstItemIndex(0);

      setActivity(msgsToEntries(msgs));
      setSessionId(sid);

      // 恢复「当前阶段」：sessions.phase / phase_status（刷新后仍能看到上次阶段）
      const sessPhase = (data.session?.phase as string | undefined) || null;
      const sessPhaseStatus = (data.session?.phaseStatus as string | undefined) || null;
      if (sessPhase) {
        setPhase({
          phase: sessPhase,
          status:
            sessPhaseStatus === 'failed'
              ? 'failed'
              : sessPhaseStatus === 'passed'
                ? 'passed'
                : 'running',
        });
      } else {
        setPhase(null);
      }

      // 恢复子 Agent 状态（刷新页面后从 DB 查询，正在运行 + 已结束的都能恢复，按 session 隔离）
      try {
        const agentsRes = await fetch(`/api/sessions/${sid}/agents`);
        if (agentsRes.ok) {
          const agentsData = await agentsRes.json();
          const agents = (agentsData.agents || []) as AgentStatus[];
          if (agents.length > 0) setAgentStatuses(agents);
        }
      } catch {
        /* 查询子 Agent 状态失败，忽略（下次 SSE 事件会重新填充） */
      }

      // 恢复结构化交付物（表格/表单…，刷新后从 DB 拉取）
      try {
        const artRes = await fetch(`/api/sessions/${sid}/artifacts`);
        if (artRes.ok) {
          const artData = await artRes.json();
          setArtifacts((artData.artifacts || []) as ArtifactRecord[]);
        }
      } catch {
        /* 查询交付物失败，忽略 */
      }

      // 先渲染（隐藏），等 Virtuoso 布局完成后再定位底部并显示——用户全程看不到跳动
      // 定位由下方「首次定位 effect」负责（确保 Virtuoso 已挂载 + 布局完成）
      setHistoryLoading(false);
      setListVisible(false);

      // 从会话记录恢复关联的沙箱（刷新页面后沙箱 ID 只存在 DB 里）
      // Drizzle 返回 camelCase: sandboxId（DB 列名 sandbox_id）
      // 注意：无绑定值时显式清空，避免残留上一个会话的沙箱 ID
      const sbId = data.session?.sandboxId as string | undefined;
      setSandboxId(sbId ?? null);
      setSandboxStatus(sbId ? '已恢复' : '');
    } catch (e) {
      console.error('加载历史失败', e);
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  // ── 向上加载更早的 50 条消息（Virtuoso 滚动接近顶部时触发） ──
  const loadOlder = useCallback(async () => {
    if (!sessionId || loadingOlder || !hasMoreHistory) return;
    if (oldestSeqRef.current == null) return; // 无游标（空会话）

    setLoadingOlder(true);
    try {
      const res = await fetch(
        `/api/sessions/${sessionId}/messages?limit=50&before=${oldestSeqRef.current}`,
      );
      if (!res.ok) throw new Error('加载失败');
      const data = await res.json();
      const olderMsgs = (data.messages || []) as HistoryMsg[];
      if (olderMsgs.length > 0) {
        const olderEntries = msgsToEntries(olderMsgs);
        // 更早的消息插到最前面（时间正序）；标记来源供 firstItemIndex 同步
        pendingOlderRef.current = true;
        setActivity((prev) => [...olderEntries, ...prev]);
        oldestSeqRef.current = olderMsgs[0].sequence;
      }
      setHasMoreHistory(!!data.hasMore);
    } catch (e) {
      console.error('加载更早消息失败', e);
    } finally {
      setLoadingOlder(false);
    }
  }, [sessionId, loadingOlder, hasMoreHistory]);

  // ── 会话操作 ──
  const handleSessionSelect = useCallback(
    (s: SessionItem) => {
      loadHistory(s.id);
    },
    [loadHistory],
  );

  // ── 页面加载时恢复会话（纯 CSR：组件仅在客户端渲染，可安全读 localStorage/URL） ──
  // 优先级：URL ?session=<id> > localStorage currentSessionId
  const sessionInitRef = useRef(false); // 恢复完成前禁止 URL 同步，防止误删参数
  useEffect(() => {
    const t = setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      const urlSid = params.get('session');
      const saved = urlSid || localStorage.getItem('currentSessionId');
      if (saved) {
        setSessionId(saved);
        loadHistory(saved);
      }
      sessionInitRef.current = true; // 标记初始化完成（即使无 saved）
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── sessionId 变化 → 同步 URL 参数（用户切换会话时地址栏跟着变，可分享/直达） ──
  useEffect(() => {
    if (!sessionInitRef.current) return; // 初始化完成前不动 URL，保留 ?session= 参数
    const url = new URL(window.location.href);
    if (sessionId) {
      url.searchParams.set('session', sessionId);
    } else {
      url.searchParams.delete('session');
    }
    window.history.replaceState({}, '', url.toString());
  }, [sessionId]);

  const handleSessionNew = useCallback(() => {
    setActivity([]);
    setSessionId(null);
    setSandboxId(null);
    setSandboxStatus('');
    setSummary('');
    setLogs([]);
    setTerminalLines([]);
    // 重置分页状态
    setLoadingOlder(false);
    setHasMoreHistory(true);
    setFirstItemIndex(0);
    oldestSeqRef.current = null;
    bubbleCountRef.current = 0;
    firstItemBaseRef.current = 0;
    lastSeqRef.current = -1;
    // 注意：不重置 listVisible——新会话保持可见；加载历史时 loadHistory 会自行隐藏再显示
    setTaskStatus(null);
    setCurrentStep(null);
    setPhase(null);
    setArtifacts([]);
  }, []);

  const handleSessionDelete = useCallback(
    async (id: string) => {
      try {
        await fetch(`/api/sessions?id=${id}`, { method: 'DELETE' });
        if (sessionId === id) handleSessionNew();
        setSidebarRefreshKey((k) => k + 1); // 触发侧栏刷新
      } catch (e) {
        console.error('删除失败', e);
      }
    },
    [sessionId, handleSessionNew],
  );

  // ── 工具调用 → ToolCallCardProps 转换 ──
  const toToolCardProps = useCallback(
    (toolName: string, args?: Record<string, unknown>, result?: unknown, error?: string): ToolCallCardProps => {
      const ok = typeof result === 'object' && result !== null && (result as Record<string, unknown>)?.success === true;
      const status = error ? 'error' : result === undefined ? 'running' : ok ? 'success' : 'error';
      const resultSummary =
        error ||
        (typeof result === 'string'
          ? result.slice(0, 200)
          : typeof result === 'object' && result !== null
            ? ((result as Record<string, unknown>)?.message as string) ||
              JSON.stringify(result).slice(0, 200)
            : '');

      // 截图工具：从结果里拼出图片查看地址（展开时用 <img> 展示）
      let imageUrl: string | undefined;
      if (toolName === 'screenshot' && result && typeof result === 'object') {
        const r = result as Record<string, unknown>;
        if (typeof r.imagePath === 'string' && typeof r.sandboxId === 'string') {
          imageUrl = `/api/sandbox?action=image&sandboxId=${encodeURIComponent(r.sandboxId)}&path=${encodeURIComponent(r.imagePath)}`;
        }
      }

      // 命令执行
      if (toolName === 'execute_command') {
        return {
          kind: 'command',
          toolName,
          command: (args?.command as string) || '',
          status,
          args,
          resultSummary,
        };
      }
      // 文件改动
      if (toolName === 'write_file' || toolName === 'edit_file') {
        const path = (args?.path as string) || '';
        const additions =
          toolName === 'write_file'
            ? String(args?.content || '').split('\n').length
            : String(args?.new_string || '').split('\n').length;
        const deletions =
          toolName === 'edit_file'
            ? String(args?.old_string || '').split('\n').length
            : 0;
        return {
          kind: 'file',
          toolName,
          files: [{ path, additions, deletions }],
          status,
          args,
          resultSummary,
        };
      }
      // 通用工具
      return {
        kind: 'generic',
        toolName,
        status,
        args,
        resultSummary,
        imageUrl,
      };
    },
    [],
  );

  // ── 将 activity 转换为聊天气泡 ──
  const bubbles = useMemo<ChatBubble[]>(() => {
    const result: ChatBubble[] = [];
    let currentBubble: ChatBubble | null = null;

    const pushBubble = () => {
      if (currentBubble && currentBubble.items.length > 0) {
        result.push(currentBubble);
      }
      currentBubble = null;
    };

    for (const entry of activity) {
      if (entry.type === 'user') {
        pushBubble();
        result.push({
          role: 'user',
          time: entry.time,
          items: [{ type: 'text', content: entry.content || '' }],
        });
        continue;
      }

      if (entry.type === 'step') {
        pushBubble();
        currentBubble = { role: 'assistant', time: entry.time, items: [] };
        continue;
      }

      if (entry.type === 'step_finish' || entry.type === 'done' || entry.type === 'error') {
        pushBubble();
        continue;
      }

      // 兼容旧数据：早期版本无 'step' 标记，孤立 assistant 内容（text/reasoning/tool_call）
      // 自动创建 assistant 气泡，避免被丢弃
      if (
        !currentBubble &&
        (entry.type === 'text' ||
          entry.type === 'reasoning' ||
          entry.type === 'tool_call')
      ) {
        currentBubble = { role: 'assistant', time: entry.time, items: [] };
      }

      if (!currentBubble) continue;

      if (entry.type === 'text') {
        const lastItem = currentBubble.items[currentBubble.items.length - 1];
        if (lastItem?.type === 'text') {
          lastItem.content = (lastItem.content || '') + (entry.content || '');
        } else {
          currentBubble.items.push({ type: 'text', content: entry.content || '' });
        }
        continue;
      }

      if (entry.type === 'reasoning') {
        const lastItem = currentBubble.items[currentBubble.items.length - 1];
        if (lastItem?.type === 'reasoning') {
          lastItem.content = (lastItem.content || '') + (entry.content || '');
        } else {
          currentBubble.items.push({ type: 'reasoning', content: entry.content || '' });
        }
        continue;
      }

      if (entry.type === 'tool_call') {
        currentBubble.items.push({
          type: 'tool',
          tool: toToolCardProps(entry.toolName || 'unknown', entry.toolArgs),
        });
        continue;
      }

      if (entry.type === 'tool_result') {
        for (let i = currentBubble.items.length - 1; i >= 0; i--) {
          const item = currentBubble.items[i];
          if (item.type === 'tool' && item.tool && item.tool.status === 'running') {
            item.tool = toToolCardProps(
              item.tool.toolName || 'unknown',
              item.tool.args,
              entry.toolResult,
            );
            break;
          }
        }
        continue;
      }

      if (entry.type === 'tool_error') {
        for (let i = currentBubble.items.length - 1; i >= 0; i--) {
          const item = currentBubble.items[i];
          if (item.type === 'tool' && item.tool && item.tool.status === 'running') {
            item.tool = toToolCardProps(
              item.tool.toolName || 'unknown',
              item.tool.args,
              undefined,
              entry.error,
            );
            break;
          }
        }
        continue;
      }
    }

    pushBubble();
    return result;
  }, [activity, toToolCardProps]);

  // ── Virtuoso 数据列表 ──
  // 用户中止后 taskStatus 归零但 phase 停留在 running：这是被中断的轮次，不展示完成分隔。
  const interruptedRun =
    !loading && taskStatus === null && phase?.status === 'running' && bubbles.length > 0;
  const virtuosoData = useMemo<VirtuosoItem[]>(() => {
    const items: VirtuosoItem[] = bubbles.map((b, i) => ({
      type: 'bubble' as const,
      bubble: b,
      bubbleIndex: i,
    }));
    if (loading || taskStatus === 'running') items.push({ type: 'loading' });
    else if (bubbles.length > 0 && !interruptedRun) items.push({ type: 'done' });
    return items;
  }, [bubbles, loading, taskStatus, interruptedRun]);

  // ── 初始高度估算（与 virtuosoData 同序；消除测量滞后导致的滚动白屏） ──
  const heightEstimates = useMemo(
    () =>
      virtuosoData.map((item) => {
        if (item.type === 'bubble' && item.bubble)
          return estimateBubbleHeight(item.bubble);
        if (item.type === 'loading') return 56;
        if (item.type === 'done') return 36;
        return 50;
      }),
    [virtuosoData],
  );

  // ── bubbles 数量变化 → 同步 Virtuoso 虚拟索引（防止向上加载时滚动跳动） ──
  // 原理：新消息插到 data 头部时，把 firstItemIndex 减小同样的量，
  // Virtuoso 按虚拟索引保持各 item 的屏幕位置不变。
  // 基准由 loadHistory 预置（100000），此处只处理"后续向上加载"的新增部分。
  // ── bubbles 数量变化 → 同帧同步 Virtuoso 虚拟索引（防止向上加载时滚动跳动） ──
  // useLayoutEffect：在浏览器 paint 前完成 firstItemIndex 调整，与 data 更新同一帧提交，
  // Virtuoso 据此保持视口内容不动（官方要求 firstItemIndex 与 data 同步更新）。
  // 仅"向上加载"（unshift 头部）才减小；新消息追加（push 尾部）不调整。
  useLayoutEffect(() => {
    const count = bubbles.length;
    const prevCount = bubbleCountRef.current;
    if (prevCount > 0) {
      const added = count - prevCount;
      if (added > 0 && pendingOlderRef.current) {
        setFirstItemIndex((prev) => Math.max(0, prev - added));
      }
    }
    pendingOlderRef.current = false;
    bubbleCountRef.current = count;
  }, [bubbles]);

  // ── 首次加载完成后定位到底部并显示（确保 Virtuoso 已挂载且布局完成） ──
  // listVisible=false 期间列表透明；定位完成后才显示，用户全程看不到跳动
  useEffect(() => {
    if (listVisible) return; // 已显示（新会话等），无需定位
    if (bubbles.length === 0) return; // 数据未就绪
    const raf = requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        virtuosoRef.current?.scrollToIndex({
          index: 'LAST',
          align: 'end',
          behavior: 'auto',
        });
        setListVisible(true);
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [listVisible, firstItemIndex, bubbles.length]);

  const addTerminal = (text: string, type: TerminalLine['type'] = 'info') => {
    const time = new Date().toLocaleTimeString();
    setTerminalLines((prev) => [...prev.slice(-500), { time, text, type }]);
  };

  const addLog = (text: string, type: LogEntry['type'] = 'info') => {
    const time = new Date().toLocaleTimeString();
    setLogs((prev) => [...prev.slice(-200), { time, text, type }]);
  };

  const addActivity = (entry: Omit<ActivityEntry, 'time'>) => {
    const time = new Date().toLocaleTimeString();
    setActivity((prev) => [...prev, { time, ...entry }]);
  };

  const callApi = async (killAfter: boolean, overrideMessage?: string) => {
    const message = (overrideMessage ?? prompt).trim();
    if (!message) return;

    setLoading(true);
    setSummary('');
    setLogs([]);
    setTerminalLines([]);
    setAgentStatuses([]); // 新任务开始：清空上一次任务的子 Agent 状态
    setPhase(null);
    abortRef.current = new AbortController();

    // 清空输入框
    setPrompt('');

    // 新建会话时清空历史，复用会话时保留
    if (!sessionId) {
      setActivity([]);
    }

    // 添加用户消息
    addActivity({ type: 'user', content: message });

    try {
      const body: Record<string, unknown> = {
        prompt: message,
        action: killAfter ? 'kill' : 'pause',
        mode: agentMode,
      };
      if (sandboxId) body.sandboxId = sandboxId;
      if (sessionId) body.sessionId = sessionId;

      const res = await apiFetch('/api/hello', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: abortRef.current.signal,
      });

      if (!res.ok) {
        const err = await res.json();
        addLog(`HTTP ${res.status}: ${err.error || '未知错误'}`, 'error');
        setLoading(false);
        return;
      }

      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          try {
            const event = JSON.parse(line.slice(6));

            // SSE 实时消息也推进增量游标（轮询去重，避免重复追加）
            if (typeof event.sequence === 'number') {
              lastSeqRef.current = Math.max(lastSeqRef.current, event.sequence);
            }

            switch (event.type) {
              case 'agent_start': {
                setAgentStatuses((prev) => [
                  ...prev.filter((a) => a.agentId !== event.agentId),
                  { agentId: event.agentId, agentRole: event.agentRole, status: 'running', task: event.task },
                ]);
                addLog(`🚀 子 Agent 启动: ${event.agentId} (${event.agentRole})`, 'info');
                break;
              }
              case 'agent_finish': {
                setAgentStatuses((prev) =>
                  prev.map((a) =>
                    a.agentId === event.agentId
                      ? { ...a, status: event.status === 'failed' ? 'failed' : 'passed' }
                      : a,
                  ),
                );
                addLog(`🏁 子 Agent 结束: ${event.agentId} → ${event.status}`, event.status === 'failed' ? 'error' : 'info');
                break;
              }

              case 'phase': {
                setPhase({
                  phase: String(event.phase || ''),
                  status:
                    event.status === 'failed'
                      ? 'failed'
                      : event.status === 'passed'
                        ? 'passed'
                        : 'running',
                  detail: typeof event.detail === 'string' ? event.detail : undefined,
                });
                addLog(`📍 阶段: ${event.phase} (${event.status})`, 'info');
                break;
              }

              case 'artifact': {
                // 结构化交付物（publish_artifact 发布）→ ArtifactView 即时渲染
                const art = event.artifact as ArtifactRecord | undefined;
                if (art?.id) {
                  setArtifacts((prev) =>
                    prev.some((a) => a.id === art.id) ? prev : [...prev, art],
                  );
                  addLog(`📦 交付物: ${art.title || art.kind}`, 'info');
                }
                break;
              }

              case 'init':
                setSandboxId(event.sandboxId);
                setSandboxStatus(event.sandboxCreated ? '新创建' : '已恢复');
                if (event.sessionId) setSessionId(event.sessionId);
                if (typeof event.capability === 'string') {
                  addLog(`🧩 能力: ${event.capability}`, 'info');
                }
                // 服务端实际使用的模式（若 env AGENT_MODE=fast 覆盖了前端选择，这里会以实际为准）
                if (event.mode === 'fast' || event.mode === 'full') setAgentMode(event.mode);
                addLog(
                  `🟢 沙箱 ${event.sandboxId?.slice(0, 12)}... ${event.sandboxCreated ? '已创建' : '已连接'}` +
                    (event.mode === 'fast' ? ' · 快速模式' : event.mode === 'full' ? ' · 完整模式' : ''),
                  'info',
                );
                break;

              case 'text':
                addActivity({ type: 'text', content: event.content });
                break;

              case 'reasoning_start':
                reasoningRef.current = '';
                break;

              case 'reasoning_delta':
                reasoningRef.current += event.content || '';
                break;

              case 'reasoning_end': {
                const r = reasoningRef.current.trim();
                reasoningRef.current = '';
                if (r) addActivity({ type: 'reasoning', content: r });
                break;
              }

              case 'tool_call':
                addActivity({ type: 'tool_call', toolName: event.toolName, toolArgs: event.args });
                addLog(`🔧 ${event.toolName}(${JSON.stringify(event.args).slice(0, 80)})`, 'tool');
                if (event.toolName === 'execute_command' && event.args?.command) {
                  addTerminal(`$ ${event.args.command}`, 'info');
                }
                break;

              case 'tool_result': {
                const ok =
                  typeof event.result === 'object' && event.result?.success === true;
                addActivity({
                  type: 'tool_result',
                  toolName: event.toolName,
                  toolResult: event.result,
                });
                const resultStr =
                  typeof event.result === 'string'
                    ? event.result.slice(0, 120)
                    : JSON.stringify(event.result).slice(0, 120);
                addLog(`${ok ? '✅' : '⚠️'} ${event.toolName}: ${resultStr}`, ok ? 'info' : 'error');

                if (event.toolName === 'execute_command' && typeof event.result === 'object') {
                  if (event.result?.stdout && event.result.stdout !== '(无输出)') {
                    addTerminal(event.result.stdout, 'stdout');
                  }
                  if (event.result?.stderr && event.result.stderr !== '(无错误)') {
                    addTerminal(event.result.stderr, 'stderr');
                  }
                  const exitCode = event.result?.exitCode;
                  if (exitCode !== undefined) {
                    addTerminal(`[exit code: ${exitCode}]`, exitCode === 0 ? 'info' : 'stderr');
                  }
                }
                break;
              }

              case 'tool_error':
                addActivity({
                  type: 'tool_error',
                  toolName: event.toolName,
                  error: event.error,
                });
                addLog(`❌ ${event.toolName}: ${event.error}`, 'error');
                break;

              case 'step_start':
                addActivity({ type: 'step', stepIndex: event.index });
                // 只有主 Agent 的步骤才更新 header 的「第 N 步」
                if (!event.agentRole || event.agentRole === 'main') {
                  setCurrentStep(typeof event.index === 'number' ? event.index : null);
                }
                addLog(`── 步骤 ${event.index} ──`, 'info');
                break;

              case 'step_finish':
                addActivity({
                  type: 'step_finish',
                  stepIndex: event.index,
                  finishReason: event.finishReason,
                });
                addLog(`步骤 ${event.index} 完成 (${event.finishReason})`, 'info');
                break;

              case 'done':
                addActivity({ type: 'done', finishReason: event.finishReason });
                addLog(`🏁 完成 (${event.finishReason})`, 'info');
                setSummary(`完成 (${event.finishReason})`);
                setTaskStatus('completed');
                setCurrentStep(null);
                setPhase((p) => (p && p.status === 'failed' ? p : { phase: 'done', status: 'passed' }));
                break;

              case 'error':
                addActivity({ type: 'error', error: event.error });
                addLog(`💥 ${event.error}`, 'error');
                setTaskStatus('failed');
                setCurrentStep(null);
                setPhase((p) => (p ? { ...p, status: 'failed' } : { phase: 'error', status: 'failed' }));
                break;
            }
          } catch {
            // 跳过非 JSON 行
          }
        }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '未知错误';
      if (
        err &&
        typeof err === 'object' &&
        'name' in err &&
        (err as Error).name !== 'AbortError'
      ) {
        addLog(`网络错误: ${msg}`, 'error');
      }
    } finally {
      setLoading(false);
      abortRef.current = null;
    }
  };

  const killSandbox = async () => {
    if (!sandboxId) return;
    setLoading(true);
    try {
      await apiFetch('/api/hello', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'echo ok', sandboxId, action: 'kill' }),
      });
      setSandboxId(null);
      setSandboxStatus('已销毁');
      addLog('🔴 沙箱已销毁', 'info');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '未知错误';
      setSandboxStatus('销毁失败: ' + msg);
    } finally {
      setLoading(false);
    }
  };

  const stopAgent = () => {
    abortRef.current?.abort();
    setLoading(false);
    setTaskStatus(null);
    addLog('⏹ 用户中止', 'info');
  };

  // ── Virtuoso item 渲染 ──
  // 顶部 Header：固定空占位，向上加载全程无感（数据到位后由 firstItemIndex 机制无感插入）
  const OlderLoader = useCallback(() => <div className="h-2" />, []);

  const renderVirtuosoItem = useCallback(
    (_index: number, item: VirtuosoItem) => {
      if (item.type === 'loading') {
        return (
          <div className="v-msg-wrap">
            <div className="v-thread-loader" aria-live="polite">
              <span className="v-agent-seal" aria-hidden="true">P</span>
              <div className="v-thread-loader-box">
                <div className="v-thread-loader-line">
                  <Loader2 size={12} aria-hidden="true" />
                  执行中…
                </div>
                <div className="v-thread-loader-bar" aria-hidden="true" />
              </div>
            </div>
          </div>
        );
      }

      if (item.type === 'done') {
        return (
          <div className="v-thread-done">
            <span>
              <CheckCircle2 size={12} aria-hidden="true" />
              本轮完成
            </span>
          </div>
        );
      }

      // type === 'bubble'
      const bubble = item.bubble!;
      return (
        <div className="v-msg-wrap">
          <MessageCard role={bubble.role} items={bubble.items} time={bubble.time} />
        </div>
      );
    },
    [],
  );


  const isRunningTask = loading || taskStatus === 'running';
  const isFailedTask = !isRunningTask && taskStatus === 'failed';
  const isCompletedTask = !isRunningTask && taskStatus === 'completed';
  const isInterruptedTask = interruptedRun && !isCompletedTask && !isFailedTask;
  const modeLocked = loading || taskStatus === 'running';
  // phase 与 taskStatus 可能来自不同刷新时刻；这里只做展示层的收口，不改写任何状态。
  const displayPhase = isCompletedTask
    ? { phase: 'done', status: 'passed' as const, detail: phase?.detail }
    : isRunningTask
      // 新一轮运行开始而 taskStatus 还停留在上一轮时，不沿用上一轮的完成阶段。
      ? phase && phase.phase !== 'done' && phase.phase !== 'error'
        ? phase
        : inferPhaseFromAgents(agentStatuses)
      : isInterruptedTask
      ? { ...phase!, status: 'running' as const }
      : isFailedTask && phase && phase.status !== 'failed'
        ? { ...phase, status: 'failed' as const }
        : phase ?? inferPhaseFromAgents(agentStatuses);

  // 纯展示推导：标题取第一条用户任务的第一行；不写回会话/数据库。
  const firstUserTask = bubbles
    .find((b) => b.role === 'user')
    ?.items.find((item) => item.type === 'text')
    ?.content?.replace(/\s+/g, ' ')
    .trim();
  const fullConversationTitle = firstUserTask || (sessionId ? '当前会话' : '新会话');
  const conversationTitle =
    fullConversationTitle.length > 28
      ? `${fullConversationTitle.slice(0, 28)}…`
      : fullConversationTitle;
  const hasConversation =
    bubbles.length > 0 ||
    historyLoading ||
    isRunningTask ||
    isFailedTask ||
    isCompletedTask ||
    Boolean(summary);
  const inspectorMeta = activePanel ? PANEL_META[activePanel] : PANEL_META.sandbox;
  const inspectorDark = activePanel === 'logs' || activePanel === 'terminal';
  const runEyebrowClass = `v-eyebrow v-run-eyebrow${
    isFailedTask ? ' is-fail' : ''
  }${!isRunningTask && !isFailedTask && !isCompletedTask && summary ? ' is-warn' : ''}`;
  const runEyebrowText = isRunningTask
    ? 'SESSION · 正在运行'
    : isFailedTask
      ? 'SESSION · 执行未通过'
      : isCompletedTask
        ? 'SESSION · 已完成'
        : isInterruptedTask
          ? 'SESSION · 已中止'
          : 'SESSION · 会话记录';
  const runMeta = isRunningTask ? (
    <span className="v-run-meta" title={summary || undefined}>
      <i className="v-meta-signal" aria-hidden="true" />
      <span>正在运行</span>
      <span>·</span>
      <span>{phase ? PHASE_LABEL[phase.phase] || phase.phase : '准备中'}</span>
      {currentStep != null && <span className="v-mono">第 {currentStep} 步</span>}
    </span>
  ) : isFailedTask ? (
    <span className="v-run-meta is-fail" title={summary || undefined}>
      <AlertTriangle size={13} aria-hidden="true" />
      <span>{summary || '任务未通过'}</span>
    </span>
  ) : isCompletedTask ? (
    <span className="v-run-meta is-ok" title={summary || undefined}>
      <CheckCircle2 size={13} aria-hidden="true" />
      <span>{summary || '任务已完成'}</span>
    </span>
  ) : isInterruptedTask ? (
    <span className="v-run-meta" title="任务已停止；已生成的记录与交付物仍然保留">
      <Info size={13} aria-hidden="true" />
      <span>已中止 · 可继续</span>
    </span>
  ) : summary ? (
    <span className="v-run-meta" title={summary}>{summary}</span>
  ) : (
    <span className="v-run-meta">等待下一步</span>
  );

  const chatInput = (
    <ChatInput
      value={prompt}
      loading={loading || taskStatus === 'running'}
      summary={summary}
      onChange={setPrompt}
      onSend={callApi}
      onStop={stopAgent}
    />
  );

  return (
    <main className={`v-app${activePanel ? ' has-inspector' : ''}`}>
      <div className="v-atmosphere" aria-hidden="true">
        <span className="v-atmo-orb v-orb-cyan" />
        <span className="v-atmo-orb v-orb-amethyst" />
        <span className="v-atmo-orb v-orb-petal" />
        <span className="v-atmo-orb v-orb-almond" />
        <span className="v-atmo-silk v-silk-a" />
        <span className="v-atmo-silk v-silk-b" />
        <span className="v-atmo-silk v-silk-c" />
        <span className="v-atmo-grain" />
      </div>

      <div className="v-shell">
        <SessionSidebar
          currentSessionId={sessionId}
          onSelect={handleSessionSelect}
          onNew={handleSessionNew}
          onDelete={handleSessionDelete}
          collapsed={sidebarCollapsed}
          onToggle={() => setSidebarCollapsed((v) => !v)}
          refreshKey={sidebarRefreshKey}
          sandboxId={sandboxId}
        />

        <section className={`v-workspace${activePanel ? ' has-inspector' : ''}`}>
          <header className="v-topline">
            <button
              type="button"
              className="v-mobile-sessions"
              onClick={() => setSidebarCollapsed(false)}
              aria-label="打开会话列表"
              title="打开会话列表"
            >
              <Menu size={14} />
              会话
            </button>
            <div className="pv-topbrand">
              <span className="pv-brandmark" aria-hidden="true">P</span>
              <span className="pv-brandcopy">
                <strong>Coding Agent</strong>
                <small>PRISM VEIL / GLASS WORKSPACE</small>
              </span>
            </div>
            <div className="pv-topstatus">
              <i aria-hidden="true" />
              {sandboxId ? '沙箱在线 · 正在工作' : '沙箱在线 · 等待任务'}
            </div>
            <div className="pv-topspacer" aria-hidden="true" />
            <div className="v-top-actions">
              <div
                className={`v-mode-switch${modeLocked ? ' is-disabled' : ''}`}
                title="快速：跳过 planner 共识 / reviewer / evaluator（更快）；完整：走完整评审流程。任务开始时生效。"
                role="group"
                aria-label="执行模式"
              >
                <span className="v-mode-label">MODE</span>
                {(['fast', 'full'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    disabled={modeLocked}
                    aria-pressed={agentMode === m}
                    onClick={() => setAgentMode(m)}
                    className={agentMode === m ? 'is-active' : ''}
                  >
                    {m === 'fast' ? '快速' : '完整'}
                  </button>
                ))}
              </div>
              <a className="v-admin-link" href="/admin" title="Agent Platform 管理台">
                管理台 <ArrowUpRight size={13} />
              </a>
              <span
                className="v-top-avatar"
                title={sandboxStatus ? `运行环境：${sandboxStatus}` : '本地工作区'}
                aria-hidden="true"
              >
                P
              </span>
            </div>
          </header>

          <div className="v-stage">
            {hasConversation ? (
              <>
                <div className="v-run-inner">
                  <header className="v-run-head">
                    <div className="v-run-title-wrap">
                      <div className={runEyebrowClass}>{runEyebrowText}</div>
                      <h1 className="v-run-title" title={fullConversationTitle}>{conversationTitle}</h1>
                    </div>
                    {runMeta}
                  </header>

                  <AgentStatusBar
                    agents={agentStatuses}
                    phase={displayPhase}
                    interrupted={isInterruptedTask}
                  />

                  <div className="v-thread-area">
                    {historyLoading ? (
                      <div className="v-thread-empty">
                        <div className="v-thread-empty-card">
                          <div className="v-eyebrow">LOADING / 会话记录</div>
                          <strong>正在翻回这页工作稿…</strong>
                          <p>历史消息、工具调用与交付物正在按顺序回到原位。</p>
                        </div>
                      </div>
                    ) : virtuosoData.length === 0 ? (
                      <div className="v-thread-empty">
                        <div className="v-thread-empty-card">
                          <div className="v-eyebrow">READY / 等待输入</div>
                          <strong>{isRunningTask ? 'Agent 思考中…' : '这页还空着。'}</strong>
                          <p>在下方输入任务并发送，你的任务会作为一张深绯便笺出现在这里，随后是工作线、工具台账与交付物。</p>
                        </div>
                      </div>
                    ) : (
                      <>
                        <Virtuoso
                          ref={virtuosoRef}
                          data={virtuosoData}
                          itemContent={renderVirtuosoItem}
                          heightEstimates={heightEstimates}
                          increaseViewportBy={{ top: 200, bottom: 250 }}
                          minOverscanItemCount={{ top: 5, bottom: 10 }}
                          skipAnimationFrameInResizeObserver
                          scrollSeekConfiguration={{
                            enter: (velocity) => Math.abs(velocity) > 600,
                            exit: (velocity) => Math.abs(velocity) < 150,
                          }}
                          components={{
                            Header: OlderLoader,
                            ScrollSeekPlaceholder: ({ height }) => (
                              <div style={{ height: height ?? 80 }} />
                            ),
                          }}
                          firstItemIndex={firstItemIndex || 0}
                          computeItemKey={(index, item) => {
                            if (item.type === 'bubble' && item.bubble !== undefined) {
                              return item.bubbleIndex ?? index;
                            }
                            if (item.type === 'loading') return 'x-loading';
                            return 'x-done';
                          }}
                          initialTopMostItemIndex={
                            firstItemIndex > 0 && bubbles.length > 0
                              ? { index: 'LAST', align: 'end' }
                              : undefined
                          }
                          rangeChanged={({ startIndex }) => {
                            if (firstItemIndex > 0 && startIndex - firstItemIndex <= 30) {
                              loadOlder();
                            }
                          }}
                          followOutput="auto"
                          atBottomThreshold={120}
                          atBottomStateChange={(isAtBottom) => setAtBottom(isAtBottom)}
                          className="h-full v-virtuoso"
                        />
                        {!atBottom && (
                          <button
                            type="button"
                            className="v-scroll-btn"
                            onClick={() => scrollToBottom()}
                            title="回到底部"
                            aria-label="回到底部"
                          >
                            <ChevronDown size={17} />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>

                <div className="v-bottom-dock">
                  {artifacts.length > 0 && (
                    <section className="v-artifacts-panel" aria-label="结构化交付物">
                      <div className="v-artifacts-head">
                        <span className="v-eyebrow">DELIVERABLES / 交付物</span>
                        <span className="v-count">{String(artifacts.length).padStart(2, '0')}</span>
                      </div>
                      <ArtifactView
                        artifacts={artifacts}
                        onSubmit={(text) => {
                          if (!(loading || taskStatus === 'running')) callApi(false, text);
                        }}
                      />
                    </section>
                  )}
                  {chatInput}
                </div>
              </>
            ) : (
              <div className="v-empty-scene">
                <div className="v-bloom-stage" aria-hidden="true">
                  <span className="v-bloom-halo is-teal" />
                  <span className="v-bloom-halo is-plum" />
                  <span className="v-bloom-halo is-warm" />
                  <PrismVeilArt idPrefix="home" />
                  <div className="v-bloom-caption">NEUTRAL PRISM · 等待第一束光</div>
                </div>
                <div className="v-empty-copy">
                  <div className="v-eyebrow">NEW SESSION / 新会话</div>
                  <h1>
                    从一个念头，
                    <br />
                    到一件<span className="is-soft">完成的作品</span>。
                  </h1>
                  <p className="v-empty-lede">
                    描述目标，Coding Agent 会规划、编码、验证，<br />并把每一步留在同一条清晰的工作线上。
                  </p>
                  <div className="pv-starter-label">START WITH A SPARK</div>
                  <div className="pv-starters">
                    {['修复一个项目问题', '整理一份数据报表', '生成可预览页面'].map((label, i) => (
                      <button key={label} type="button" className="pv-starter" onClick={() => setPrompt(STARTER_PROMPTS[i] || label)}>
                        <i aria-hidden="true" />{label}
                      </button>
                    ))}
                  </div>
                  <p className="pv-empty-micro">规划&nbsp; →&nbsp; 执行&nbsp; →&nbsp; 验证&nbsp; →&nbsp; 交付</p>
                  <p className="pv-empty-micro is-copy">所有过程与交付物都留在当前会话</p>
                </div>
                {chatInput}
              </div>
            )}
          </div>

          <aside
            className={`v-inspector${activePanel ? ' is-open' : ''}${inspectorDark ? ' is-dark' : ''}`}
            aria-label={activePanel ? inspectorMeta.title : '检查器'}
            aria-hidden={!activePanel}
          >
            <header className="v-inspector-head">
              <div>
                <div className="v-eyebrow">{inspectorMeta.eyebrow}</div>
                <h2 className="v-inspector-title">{inspectorMeta.title}</h2>
                <p className="v-inspector-lede">{inspectorMeta.lede}</p>
              </div>
              <button
                type="button"
                className="v-icon-btn v-inspector-close"
                onClick={() => setActivePanel(null)}
                aria-label="收起检查器"
                title="收起检查器"
              >
                <X size={16} />
              </button>
            </header>
            <div className="v-inspector-body">
              <div className={`v-ins-panel${activePanel === 'sandbox' ? ' is-active' : ''}`}>
                <SandboxPanel
                  sandboxId={sandboxId}
                  terminalLines={terminalLines}
                  onSandboxExpired={() => {
                    setSandboxId(null);
                    setSandboxStatus('沙箱已过期');
                    addLog('⏳ 沙箱已过期被回收，请重新发送任务', 'error');
                  }}
                />
              </div>

              <div className={`v-ins-panel${activePanel === 'logs' ? ' is-active' : ''}`}>
                <LogPanel modelLogs={logs} />
              </div>

              <div className={`v-ins-panel v-terminal-only${activePanel === 'terminal' ? ' is-active' : ''}`}>
                <div className="v-terminal-pane">
                  <div className="v-terminal-top">
                    <i />
                    <i />
                    <i />
                    <span className="v-terminal-label">
                      zsh{sandboxId ? ` — ${sandboxId.slice(0, 12)}` : ' — no sandbox'}
                    </span>
                    <span className="v-terminal-count">{terminalLines.length} 条</span>
                  </div>
                  <div className="v-terminal-body" tabIndex={0} aria-label="终端输出">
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
                <div className="v-terminal-foot">
                  <span>{sandboxId ? 'sandbox connected' : 'no sandbox'}</span>
                  <span className="is-ok">命令输出与会话同步 · 只读记录</span>
                </div>
              </div>

              <div className={`v-ins-panel${activePanel === 'apikey' ? ' is-active' : ''}`}>
                <ApiKeySettings
                  apiKey={apiKey}
                  e2bApiKey={e2bApiKey}
                  qqBot={qqBot}
                  onSave={(k, e2bK, qq) => {
                    setApiKey(k);
                    setE2bApiKey(e2bK);
                    setQqBot(qq);
                  }}
                />
              </div>

              <div className={`v-ins-panel${activePanel === 'skills' ? ' is-active' : ''}`}>
                <SkillsPanel />
              </div>

              <div className={`v-ins-panel${activePanel === 'interview' ? ' is-active' : ''}`}>
                <InterviewSettings />
              </div>
            </div>
          </aside>

          <RightStatusBar
            activePanel={activePanel}
            onPanelChange={handlePanelChange}
            sandboxId={sandboxId}
            loading={loading}
            logCount={logs.length}
            terminalCount={terminalLines.length}
            onKillSandbox={killSandbox}
          />
        </section>
      </div>

      {showQQGuide && (
        <div className="v-modal-layer" onClick={() => setShowQQGuide(false)}>
          <section
            className="v-modal-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="qq-guide-title"
            aria-describedby="qq-guide-desc"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="v-icon-btn v-modal-close"
              onClick={() => setShowQQGuide(false)}
              title="关闭"
              aria-label="关闭 QQ 绑定提醒"
            >
              <X size={16} />
            </button>
            <div className="v-modal-mark" aria-hidden="true">
              <MessageCircle size={20} />
            </div>
            <div className="v-eyebrow">CONNECT / QQ</div>
            <h2 id="qq-guide-title">让结果，主动找到你。</h2>
            <p id="qq-guide-desc">
              绑定 QQ 机器人之后，任务完成与重要结果可以直接送到你的聊天窗口。你仍然可以回到这里，查看完整的运行过程与交付物。
            </p>
            <ul className="v-modal-points">
              <li><CheckCircle2 size={13} aria-hidden="true" />任务完成时收到通知</li>
              <li><CheckCircle2 size={13} aria-hidden="true" />面试提醒按你的时间表送达</li>
              <li><CheckCircle2 size={13} aria-hidden="true" />密钥只保存在当前浏览器</li>
            </ul>
            <div className="v-modal-actions">
              <button
                type="button"
                className="v-btn v-btn-ghost"
                onClick={() => setShowQQGuide(false)}
              >
                稍后再说
              </button>
              <button
                type="button"
                className="v-btn v-btn-primary"
                onClick={() => {
                  setShowQQGuide(false);
                  setActivePanel('apikey');
                }}
              >
                去绑定 QQ <ArrowUpRight size={14} />
              </button>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
