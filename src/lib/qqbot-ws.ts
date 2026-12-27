import { getAccessToken } from './qq-bot';
import { handleQqEvent } from './qq-inbound';

/**
 * QQ 官方机器人 WebSocket 常驻接收。
 *
 * 适用于 QQ 开放平台「事件订阅与回调地址」选择 **WebSocket** 方式的场景：
 * 不需要公网回调地址/域名，由本服务出站连接 QQ 网关。
 *
 * 协议（QQ 机器人 API v2）：
 *   GET https://api.bot.qq.com/gateway（Authorization: QQBot token）→ { url }
 *   连接后服务端发 op=10 Hello（heartbeat_interval）
 *     → 客户端 op=2 Identify {token:"QQBot <token>", intents:1<<25, shard:[0,1]}
 *       （或断线重连时：op=6 Resume {token, session_id, seq}）
 *   → 服务端 op=0 Dispatch（t=READY / C2C_MESSAGE_CREATE …，带 s=seq）
 *   → 客户端 op=1 Heartbeat {d: seq}（按 heartbeat_interval）
 *   op=11 Heartbeat ACK；op=7 Reconnect；op=9 Invalid Session（清状态重连）
 *
 * 收到 C2C_MESSAGE_CREATE → 复用 webhook 的 handleQqEvent（同一套规范化/去重/回复逻辑）。
 */

export interface QqWsLogger {
  info: (...args: any[]) => void;
  warn: (...args: any[]) => void;
  error: (...args: any[]) => void;
}

export interface QqWsClientOptions {
  /** 可注入的 WebSocket 实现（测试用；默认 globalThis.WebSocket） */
  WebSocketImpl?: any;
  /** 默认 getAccessToken()（用 env 里的 QQ_BOT_APP_ID/SECRET） */
  getToken?: () => Promise<string>;
  /** 默认 GET https://api.bot.qq.com/gateway */
  fetchGatewayUrl?: (token: string) => Promise<string | null>;
  /** 收到事件（默认 handleQqEvent）；测试可注入 */
  onEvent?: (payload: any) => Promise<void> | void;
  logger?: QqWsLogger;
  reconnectDelayMs?: number;
  intents?: number;
}

const DEFAULT_GATEWAY = 'wss://api.bot.qq.com/websocket';
const DEFAULT_INTENTS = 1 << 25; // GROUP_AND_C2C_EVENT
const DEFAULT_RECONNECT_MS = 3000;

async function defaultFetchGatewayUrl(token: string): Promise<string | null> {
  try {
    const res = await fetch('https://api.bot.qq.com/gateway', {
      headers: { Authorization: `QQBot ${token}` },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { url?: string };
    return typeof data?.url === 'string' && data.url ? data.url : null;
  } catch {
    return null;
  }
}

export interface QqWsClient {
  start(): void;
  stop(): void;
  /** 仅测试用：当前 seq / sessionId */
  getState(): { seq: number | null; sessionId: string | null };
}

export function createQqWsClient(opts: QqWsClientOptions = {}): QqWsClient {
  const WSImpl: any =
    opts.WebSocketImpl ?? (globalThis as any).WebSocket;
  if (!WSImpl) {
    throw new Error('[qqbot-ws] 当前运行时没有 WebSocket 实现（需要 Node 22+ 或注入实现）');
  }
  const log: QqWsLogger = opts.logger ?? console;
  const onEvent = opts.onEvent ?? ((p: any) => handleQqEvent(p));
  const getToken = opts.getToken ?? (() => getAccessToken());
  const fetchGatewayUrl = opts.fetchGatewayUrl ?? defaultFetchGatewayUrl;
  const reconnectDelayMs = opts.reconnectDelayMs ?? DEFAULT_RECONNECT_MS;
  const intents = opts.intents ?? DEFAULT_INTENTS;

  let sock: any = null;
  let hbTimer: any = null;
  let reconnectTimer: any = null;
  let stopped = false;
  let seq: number | null = null;
  let sessionId: string | null = null;
  let attempts = 0;

  function clearHeartbeat() {
    if (hbTimer) {
      clearInterval(hbTimer);
      hbTimer = null;
    }
  }

  function scheduleReconnect(reason: string) {
    if (stopped) return;
    if (reconnectTimer) return;
    attempts++;
    const delay = Math.min(reconnectDelayMs * Math.min(attempts, 5), 30_000);
    log.warn(`[qqbot-ws] ${reason}，${delay}ms 后重连（第 ${attempts} 次）`);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void connect();
    }, delay);
  }

  function send(obj: unknown) {
    try {
      sock?.send(JSON.stringify(obj));
      return true;
    } catch (e: any) {
      log.error('[qqbot-ws] send 失败:', e?.message || e);
      return false;
    }
  }

  function handleMessage(raw: any) {
    let payload: any;
    try {
      payload = JSON.parse(typeof raw === 'string' ? raw : String(raw));
    } catch {
      return;
    }
    const op = payload?.op;

    if (op === 10) {
      // Hello → 心跳 + Identify/Resume
      const interval = Number(payload?.d?.heartbeat_interval) || 30000;
      clearHeartbeat();
      hbTimer = setInterval(() => {
        send({ op: 1, d: seq });
      }, interval);
      void (async () => {
        let token: string;
        try {
          token = await currentToken();
        } catch (e: any) {
          log.error('[qqbot-ws] 取 token 失败:', e?.message || e);
          try {
            sock?.close();
          } catch {}
          return;
        }
        if (sessionId && seq !== null) {
          send({ op: 6, d: { token: `QQBot ${token}`, session_id: sessionId, seq } });
          log.info(`[qqbot-ws] 已发送 Resume（session=${sessionId.slice(0, 8)} seq=${seq}）`);
        } else {
          send({ op: 2, d: { token: `QQBot ${token}`, intents, shard: [0, 1] } });
        }
      })();
      return;
    }

    if (op === 0) {
      if (typeof payload.s === 'number') seq = payload.s;
      const t = payload.t as string;
      if (t === 'READY') {
        sessionId = payload?.d?.session_id || sessionId;
        attempts = 0;
        log.info(`[qqbot-ws] READY session=${String(sessionId).slice(0, 8)} user=${payload?.d?.user?.username || ''}`);
      } else if (t === 'RESUMED') {
        attempts = 0;
        log.info('[qqbot-ws] RESUMED');
      } else if (t === 'C2C_MESSAGE_CREATE') {
        // 用 .then 包一层：onEvent 同步 throw 也不会从 onmessage 冒出去弄崩连接
        void Promise.resolve()
          .then(() => onEvent(payload))
          .catch((e: any) => log.error('[qqbot-ws] onEvent 异常:', e?.message || e));
      } else {
        log.info(`[qqbot-ws] 事件: ${t}`);
      }
      return;
    }

    if (op === 7) {
      log.warn('[qqbot-ws] 收到 op=7 Reconnect，准备重连');
      try {
        sock?.close();
      } catch {}
      return;
    }

    if (op === 9) {
      log.warn('[qqbot-ws] 收到 op=9 Invalid Session，清空 session 重新 Identify');
      sessionId = null;
      seq = null;
      try {
        sock?.close();
      } catch {}
      return;
    }
    // op=11 Heartbeat ACK 等忽略
  }

  let tokenPromise: Promise<string> | null = null;
  function currentToken(): Promise<string> {
    if (!tokenPromise) {
      tokenPromise = getToken().catch((e) => {
        tokenPromise = null; // 失败不缓存 → 下次重连会重新取
        throw e;
      });
    }
    return tokenPromise;
  }

  async function connect(): Promise<void> {
    if (stopped) return;
    try {
      let token: string;
      try {
        token = await currentToken();
      } catch (e: any) {
        log.error('[qqbot-ws] 获取 token 失败:', e?.message || e);
        scheduleReconnect('token 获取失败');
        return;
      }
      let url: string | null = null;
      try {
        url = await fetchGatewayUrl(token);
      } catch {
        url = null;
      }
      if (stopped) return;

      const ws = new WSImpl(url || DEFAULT_GATEWAY);
      sock = ws;

      ws.onmessage = (ev: any) => {
        if (ws !== sock) return;
        handleMessage(ev?.data);
      };
      ws.onerror = (ev: any) => {
        log.warn('[qqbot-ws] WebSocket error:', ev?.message || ev?.error?.message || '');
      };
      ws.onclose = (ev: any) => {
        if (ws !== sock) return;
        clearHeartbeat();
        sock = null;
        log.warn(`[qqbot-ws] 连接关闭 code=${ev?.code ?? '?'} reason=${ev?.reason || ''}`);
        scheduleReconnect('连接关闭');
      };
      ws.onopen = () => {
        log.info('[qqbot-ws] 已连接 QQ 网关，等待 Hello…');
      };
    } catch (e: any) {
      log.error('[qqbot-ws] 连接异常:', e?.message || e);
      scheduleReconnect('连接异常');
    }
  }

  return {
    start() {
      stopped = false;
      void connect();
    },
    stop() {
      stopped = true;
      clearHeartbeat();
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      try {
        sock?.close();
      } catch {}
      sock = null;
    },
    getState() {
      return { seq, sessionId };
    },
  };
}

// ── 进程级单例（instrumentation.ts 调 startQqWsListener）──

let singleton: QqWsClient | null = null;

export function startQqWsListener(): void {
  const g = globalThis as any;
  if (singleton || g.__qqWsListenerStarted) return;
  g.__qqWsListenerStarted = true;
  singleton = createQqWsClient();
  singleton.start();
  console.log('[qqbot-ws] WebSocket 常驻监听已启动（intents=1<<25，QQ_TRANSPORT=websocket）');
}
