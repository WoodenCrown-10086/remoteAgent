import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createQqWsClient } from '@/lib/qqbot-ws';

class FakeWS {
  static instances: FakeWS[] = [];
  url: string;
  sent: any[] = [];
  onopen?: (e?: any) => void;
  onmessage?: (e?: any) => void;
  onclose?: (e?: any) => void;
  onerror?: (e?: any) => void;
  closed = false;

  constructor(url: string) {
    this.url = url;
    FakeWS.instances.push(this);
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.closed = true;
    this.onclose?.({ code: 1000, reason: 'client close' });
  }
  serverSend(obj: any) {
    this.onmessage?.({ data: JSON.stringify(obj) });
  }
}

const silent = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

function makeClient(onEvent = vi.fn()) {
  return createQqWsClient({
    WebSocketImpl: FakeWS as any,
    getToken: async () => 'tok-1',
    fetchGatewayUrl: async () => 'wss://gw.test',
    onEvent,
    logger: silent,
    reconnectDelayMs: 1000,
  });
}

beforeEach(() => {
  FakeWS.instances = [];
  vi.clearAllMocks();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('QQ WebSocket 网关接收', () => {
  it('Hello → Identify → READY → C2C_MESSAGE_CREATE → onEvent；心跳带 seq', async () => {
    const onEvent = vi.fn();
    const client = makeClient(onEvent);
    client.start();
    await vi.advanceTimersByTimeAsync(0);

    expect(FakeWS.instances.length).toBe(1);
    const ws = FakeWS.instances[0];
    expect(ws.url).toBe('wss://gw.test');

    ws.serverSend({ op: 10, d: { heartbeat_interval: 1000 } });
    await vi.advanceTimersByTimeAsync(0);
    expect(ws.sent).toContainEqual({
      op: 2,
      d: { token: 'QQBot tok-1', intents: 1 << 25, shard: [0, 1] },
    });

    ws.serverSend({ op: 0, t: 'READY', s: 1, d: { session_id: 'sess-1' } });
    ws.serverSend({
      op: 0,
      t: 'C2C_MESSAGE_CREATE',
      s: 2,
      d: { id: 'm1', content: 'hi', author: { user_openid: 'U1' } },
    });
    await vi.advanceTimersByTimeAsync(0);

    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(onEvent.mock.calls[0][0]).toMatchObject({ t: 'C2C_MESSAGE_CREATE', d: { id: 'm1' } });
    expect(client.getState()).toEqual({ seq: 2, sessionId: 'sess-1' });

    // 心跳：1000ms 后发 op=1，d=最近 seq
    await vi.advanceTimersByTimeAsync(1000);
    expect(ws.sent.some((m) => m.op === 1 && m.d === 2)).toBe(true);

    client.stop();
  });

  it('连接断开 → 重连 → 发 op=6 Resume（带 session_id + seq）', async () => {
    const client = makeClient();
    client.start();
    await vi.advanceTimersByTimeAsync(0);
    const ws1 = FakeWS.instances[0];
    ws1.serverSend({ op: 10, d: { heartbeat_interval: 1000 } });
    await vi.advanceTimersByTimeAsync(0);
    ws1.serverSend({ op: 0, t: 'READY', s: 5, d: { session_id: 'sess-9' } });

    // 服务端断开
    ws1.onclose?.({ code: 1006, reason: 'drop' });
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(0);

    expect(FakeWS.instances.length).toBe(2);
    const ws2 = FakeWS.instances[1];
    ws2.serverSend({ op: 10, d: { heartbeat_interval: 1000 } });
    await vi.advanceTimersByTimeAsync(0);

    const resume = ws2.sent.find((m) => m.op === 6);
    expect(resume).toBeTruthy();
    expect(resume.d.session_id).toBe('sess-9');
    expect(resume.d.seq).toBe(5);
    expect(resume.d.token).toBe('QQBot tok-1');
    // 不应重新 Identify
    expect(ws2.sent.some((m) => m.op === 2)).toBe(false);

    client.stop();
  });

  it('op=9 Invalid Session → 清空 session → 重连后重新 Identify', async () => {
    const client = makeClient();
    client.start();
    await vi.advanceTimersByTimeAsync(0);
    let ws = FakeWS.instances[0];
    ws.serverSend({ op: 10, d: { heartbeat_interval: 1000 } });
    ws.serverSend({ op: 0, t: 'READY', s: 3, d: { session_id: 'sess-x' } });
    await vi.advanceTimersByTimeAsync(0);

    ws.serverSend({ op: 9, d: false });
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(0);

    expect(FakeWS.instances.length).toBe(2);
    ws = FakeWS.instances[1];
    ws.serverSend({ op: 10, d: { heartbeat_interval: 1000 } });
    await vi.advanceTimersByTimeAsync(0);
    expect(ws.sent.some((m) => m.op === 2)).toBe(true);
    expect(ws.sent.some((m) => m.op === 6)).toBe(false);
    expect(client.getState()).toEqual({ seq: null, sessionId: null });

    client.stop();
  });

  it('op=7 Reconnect → 关闭并重连（resume）', async () => {
    const client = makeClient();
    client.start();
    await vi.advanceTimersByTimeAsync(0);
    const ws1 = FakeWS.instances[0];
    ws1.serverSend({ op: 10, d: { heartbeat_interval: 1000 } });
    ws1.serverSend({ op: 0, t: 'READY', s: 7, d: { session_id: 'sess-7' } });
    await vi.advanceTimersByTimeAsync(0);

    ws1.serverSend({ op: 7 });
    expect(ws1.closed).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeWS.instances.length).toBe(2);

    client.stop();
  });

  it('onEvent 抛错不会弄崩连接', async () => {
    const onEvent = vi.fn(() => {
      throw new Error('boom');
    });
    const client = makeClient(onEvent);
    client.start();
    await vi.advanceTimersByTimeAsync(0);
    const ws = FakeWS.instances[0];
    ws.serverSend({ op: 10, d: { heartbeat_interval: 1000 } });
    await vi.advanceTimersByTimeAsync(0);
    ws.serverSend({ op: 0, t: 'C2C_MESSAGE_CREATE', s: 1, d: { id: 'm1' } });
    await vi.advanceTimersByTimeAsync(0);
    expect(onEvent).toHaveBeenCalledTimes(1);
    // 连接还在（没有 onclose）
    expect(ws.closed).toBe(false);
    client.stop();
  });

  it('token 获取失败 → 不崩溃，稍后重试', async () => {
    const getToken = vi
      .fn()
      .mockRejectedValueOnce(new Error('no token'))
      .mockResolvedValue('tok-2');
    const client = createQqWsClient({
      WebSocketImpl: FakeWS as any,
      getToken,
      fetchGatewayUrl: async () => 'wss://gw.test',
      onEvent: vi.fn(),
      logger: silent,
      reconnectDelayMs: 1000,
    });
    client.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeWS.instances.length).toBe(0);

    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeWS.instances.length).toBe(1);
    client.stop();
  });
});
