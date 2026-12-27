import { beforeEach, describe, expect, it, vi } from 'vitest';

const dbMock = vi.hoisted(() => ({
  insertQqInboundMessage: vi.fn(),
  updateQqInboundMessage: vi.fn(),
  getLatestQqSessionIdForOpenid: vi.fn(),
  findSessionByQuoteIndex: vi.fn(),
}));
const botMock = vi.hoisted(() => ({ sendC2CMessage: vi.fn() }));
const taskGet = vi.hoisted(() => vi.fn());
const arbiterMock = vi.hoisted(() => ({
  decideSession: vi.fn(),
  recordSessionDecision: vi.fn(),
  isNewSessionCommand: vi.fn((t: string) => ['新会话', '新对话', '/new'].includes(String(t).trim())),
  CONTEXT_NEAR_LIMIT_RATIO: 0.95,
}));
const createSessionMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/qq-inbound-db', () => dbMock);
vi.mock('@/lib/qq-bot', () => botMock);
vi.mock('@/lib/task-manager', () => ({ taskManager: { get: taskGet } }));
vi.mock('@/agent/platform/session-arbiter', () => arbiterMock);
vi.mock('@/db/db', () => ({ createSession: createSessionMock }));

import { handleQqEvent } from '@/lib/qq-inbound';

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

function sseInit(sessionId: string): Response {
  const body = [
    `data: ${JSON.stringify({ type: 'init', sessionId, sandboxId: 'sb', agent: 'coding-agent' })}`,
    '',
    `data: ${JSON.stringify({ type: 'done' })}`,
    '',
  ].join('\n');
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

function textEvent(over: any = {}) {
  return {
    op: 0,
    t: 'C2C_MESSAGE_CREATE',
    d: {
      id: 'm1',
      content: '你好',
      message_type: 0,
      author: { user_openid: 'U1', username: '小胡' },
      ...over,
    },
  };
}

function lastUpdate() {
  const calls = dbMock.updateQqInboundMessage.mock.calls;
  return calls[calls.length - 1];
}

beforeEach(() => {
  vi.clearAllMocks();
  dbMock.insertQqInboundMessage.mockResolvedValue(true);
  dbMock.updateQqInboundMessage.mockResolvedValue(undefined);
  dbMock.getLatestQqSessionIdForOpenid.mockResolvedValue(null);
  dbMock.findSessionByQuoteIndex.mockResolvedValue(null);
  botMock.sendC2CMessage.mockResolvedValue(undefined);
  taskGet.mockReturnValue(null);
  fetchMock.mockResolvedValue(sseInit('sess-new'));
  delete process.env.QQ_AGENT_MODE;

  // 仲裁默认：无引用时 → continue 最近 session
  arbiterMock.decideSession.mockReset();
  arbiterMock.decideSession.mockResolvedValue({
    action: 'continue',
    method: 'rule',
    reason: 'test-default',
  });
  arbiterMock.recordSessionDecision.mockReset();
  arbiterMock.recordSessionDecision.mockResolvedValue(undefined);
  arbiterMock.isNewSessionCommand.mockImplementation((t: string) =>
    ['新会话', '新对话', '/new'].includes(String(t).trim()),
  );
  createSessionMock.mockReset();
  createSessionMock.mockResolvedValue({ id: 'sess-fresh', title: '新会话' });
});

describe('handleQqEvent —— 文字消息', () => {
  it('入站入库 → 回执 → 调 /api/hello（带 x-qq 头）→ 读 SSE 记 session → processed', async () => {
    await handleQqEvent(textEvent(), { baseUrl: 'http://localhost:3000' });

    // 入库（去重用的 msgId 即 qq_messages 主键）
    expect(dbMock.insertQqInboundMessage).toHaveBeenCalledTimes(1);
    const ins: any = dbMock.insertQqInboundMessage.mock.calls[0][0];
    expect(ins.id).toBe('m1');
    expect(ins.openid).toBe('U1');
    expect(ins.text).toBe('你好');

    // 回执（被动回复 seq=1）
    expect(botMock.sendC2CMessage).toHaveBeenCalledTimes(1);
    const ack = botMock.sendC2CMessage.mock.calls[0];
    expect(ack[0]).toBe('U1');
    expect(ack[1]).toContain('收到');
    expect(ack[3]).toEqual({ msgId: 'm1', msgSeq: 1 });

    // 调 /api/hello + 被动回复头 seq=2
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://localhost:3000/api/hello');
    expect(init.headers['x-qq-bot-openid']).toBe('U1');
    expect(init.headers['x-qq-msg-id']).toBe('m1');
    expect(init.headers['x-qq-msg-seq']).toBe('2');
    const sentBody = JSON.parse(init.body);
    expect(sentBody).toMatchObject({ prompt: '你好', mode: 'fast' });
    expect(sentBody.sessionId).toBeUndefined();

    // 状态流转 + 记下 sessionId
    expect(dbMock.updateQqInboundMessage.mock.calls[0][1]).toEqual({ status: 'processing' });
    expect(lastUpdate()[1]).toEqual({ status: 'processed', sessionId: 'sess-new' });
  });

  it('复用同一 QQ 用户上次的 session（续聊）', async () => {
    dbMock.getLatestQqSessionIdForOpenid.mockResolvedValue('sess-old');
    fetchMock.mockResolvedValue(sseInit('sess-old'));
    await handleQqEvent(textEvent(), { baseUrl: 'http://localhost:3000' });
    const sentBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sentBody.sessionId).toBe('sess-old');
  });

  it('重复推送（insert false）→ 完全忽略（不回复、不调 hello）', async () => {
    dbMock.insertQqInboundMessage.mockResolvedValue(false);
    await handleQqEvent(textEvent());
    expect(botMock.sendC2CMessage).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(dbMock.updateQqInboundMessage).not.toHaveBeenCalled();
  });

  it('同一 session 正在跑任务 → 回「还在处理中」，不并发执行', async () => {
    dbMock.getLatestQqSessionIdForOpenid.mockResolvedValue('sess-busy');
    taskGet.mockReturnValue('running');
    await handleQqEvent(textEvent(), { baseUrl: 'http://localhost:3000' });
    expect(fetchMock).not.toHaveBeenCalled();
    const call = botMock.sendC2CMessage.mock.calls[0];
    expect(call[1]).toContain('还在处理中');
    expect(call[3]).toEqual({ msgId: 'm1', msgSeq: 1 });
    expect(lastUpdate()[1]).toEqual({ status: 'busy' });
  });

  it('fetch /api/hello 失败 → status failed + 回错误提示（seq 2）', async () => {
    fetchMock.mockRejectedValue(new Error('boom'));
    await handleQqEvent(textEvent(), { baseUrl: 'http://localhost:3000' });
    expect(lastUpdate()[1]).toEqual({ status: 'failed' });
    expect(botMock.sendC2CMessage).toHaveBeenCalledTimes(2);
    const errCall = botMock.sendC2CMessage.mock.calls[1];
    expect(errCall[1]).toContain('出了点问题');
    expect(errCall[3]).toEqual({ msgId: 'm1', msgSeq: 2 });
  });

  it('QQ_AGENT_MODE=full → body.mode=full', async () => {
    process.env.QQ_AGENT_MODE = 'full';
    await handleQqEvent(textEvent(), { baseUrl: 'http://localhost:3000' });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).mode).toBe('full');
  });
});

describe('handleQqEvent —— 非文字消息（保留兼容）', () => {
  it('纯图片 → 入库（parts 保留）→ 回暂不支持 → unsupported；不调 Agent', async () => {
    const ev = textEvent({
      content: '',
      attachments: [{ content_type: 'image/jpeg', url: 'https://example.com/a.jpg', width: 10, height: 10 }],
    });
    await handleQqEvent(ev);
    expect(fetchMock).not.toHaveBeenCalled();
    const ins: any = dbMock.insertQqInboundMessage.mock.calls[0][0];
    expect(ins.parts).toEqual([
      {
        type: 'image',
        url: 'https://example.com/a.jpg',
        contentType: 'image/jpeg',
        filename: undefined,
        width: 10,
        height: 10,
        size: undefined,
      },
    ]);
    expect(ins.text).toBe('');
    const sent = botMock.sendC2CMessage.mock.calls[0];
    expect(sent[1]).toContain('图片');
    expect(sent[1]).toContain('只支持文字');
    expect(sent[3]).toEqual({ msgId: 'm1', msgSeq: 1 });
    expect(lastUpdate()[1]).toEqual({ status: 'unsupported' });
  });

  it('语音 / 表情 / 卡片都归为「暂不支持」', async () => {
    await handleQqEvent(
      textEvent({
        content: '',
        attachments: [{ content_type: 'voice', url: 'x', voice_wav_url: 'y', asr_refer_text: '转写' }],
      }),
    );
    expect(botMock.sendC2CMessage.mock.calls[0][1]).toContain('语音');

    vi.clearAllMocks();
    dbMock.insertQqInboundMessage.mockResolvedValue(true);
    dbMock.updateQqInboundMessage.mockResolvedValue(undefined);
    botMock.sendC2CMessage.mockResolvedValue(undefined);
    fetchMock.mockResolvedValue(sseInit('s'));
    await handleQqEvent({ t: 'C2C_MESSAGE_CREATE', d: { id: 'ark1', content: '', message_type: 3, author: { user_openid: 'U1' }, ark_data: { ark_name: '小程序' } } });
    expect(botMock.sendC2CMessage.mock.calls[0][1]).toContain('卡片消息');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('文字+图片混合 → 仍处理文字部分（prompt=文字）', async () => {
    await handleQqEvent(
      textEvent({ content: '看这个图', attachments: [{ content_type: 'image/png', url: 'https://example.com/p.png' }] }),
      { baseUrl: 'http://localhost:3000' },
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).prompt).toBe('看这个图');
  });
});

describe('handleQqEvent —— 其他', () => {
  it('非 C2C_MESSAGE_CREATE 事件直接忽略', async () => {
    await handleQqEvent({ t: 'GROUP_AT_MESSAGE_CREATE', d: { id: 'g1', content: 'hi' } });
    expect(dbMock.insertQqInboundMessage).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('没有 msg id 的事件忽略', async () => {
    await handleQqEvent({ t: 'C2C_MESSAGE_CREATE', d: { content: 'hi' } });
    expect(dbMock.insertQqInboundMessage).not.toHaveBeenCalled();
  });
});

describe('handleQqEvent —— QQ 引用消息 → 对应 session', () => {
  const quotedEvent = () =>
    textEvent({
      content: '好的',
      message_type: 103,
      message_scene: { source: 'default', ext: ['ref_msg_idx=REF_QUOTED_1', 'msg_idx=REF_NEW_1'] },
      msg_elements: [{ msg_idx: 'REF_QUOTED_1', message_type: 103, content: '之前 Agent 的回复' }],
    });

  it('ref_msg_idx → findSessionByQuoteIndex 命中 → 用被引用消息的 session', async () => {
    dbMock.getLatestQqSessionIdForOpenid.mockResolvedValue('sess-latest');
    dbMock.findSessionByQuoteIndex.mockResolvedValue('sess-quoted');
    fetchMock.mockResolvedValue(sseInit('sess-quoted'));

    await handleQqEvent(quotedEvent(), { baseUrl: 'http://localhost:3000' });

    expect(dbMock.findSessionByQuoteIndex).toHaveBeenCalledWith('REF_QUOTED_1');
    expect(arbiterMock.decideSession).not.toHaveBeenCalled();
    const sentBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sentBody.sessionId).toBe('sess-quoted');
    expect(sentBody.prompt).toBe('好的');
    expect(sentBody.mode).toBe('fast');

    // ref_msg_idx / msg_idx 也落库
    const ins: any = dbMock.insertQqInboundMessage.mock.calls[0][0];
    expect(ins.refMsgIdx).toBe('REF_QUOTED_1');
    expect(ins.msgIdx).toBe('REF_NEW_1');
    // 最后记到被引用 session
    expect(lastUpdate()[1]).toEqual({ status: 'processed', sessionId: 'sess-quoted' });
  });

  it('引用未命中 → 回退最近 session', async () => {
    dbMock.getLatestQqSessionIdForOpenid.mockResolvedValue('sess-latest');
    dbMock.findSessionByQuoteIndex.mockResolvedValue(null);

    await handleQqEvent(quotedEvent(), { baseUrl: 'http://localhost:3000' });
    const sentBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sentBody.sessionId).toBe('sess-latest');
  });

  it('引用的那个 session 正在跑 → busy（按引用 session 判断，不是看最近 session）', async () => {
    dbMock.getLatestQqSessionIdForOpenid.mockResolvedValue('sess-latest');
    dbMock.findSessionByQuoteIndex.mockResolvedValue('sess-quoted');
    taskGet.mockImplementation((sid: string) => (sid === 'sess-quoted' ? 'running' : null));

    await handleQqEvent(quotedEvent(), { baseUrl: 'http://localhost:3000' });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(botMock.sendC2CMessage.mock.calls[0][1]).toContain('还在处理中');
    expect(lastUpdate()[1]).toEqual({ status: 'busy' });
    taskGet.mockReturnValue(null);
  });
});

describe('handleQqEvent —— 会话仲裁（Session Arbiter）接入', () => {
  const usage = (ratio: number) => ({
    totalTokens: Math.round(15000 * ratio),
    budget: 15000,
    ratio,
    messageCount: 4,
    summaryTokens: 0,
  });

  it('无引用 → 调 decideSession → continue 时沿用最近 session', async () => {
    dbMock.getLatestQqSessionIdForOpenid.mockResolvedValue('sess-latest');
    arbiterMock.decideSession.mockResolvedValue({
      action: 'continue',
      method: 'llm',
      confidence: 0.88,
      reason: '同一话题',
      contextUsage: usage(0.2),
    });
    await handleQqEvent(textEvent(), { baseUrl: 'http://localhost:3000' });

    expect(arbiterMock.decideSession).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: '你好',
        lastSessionId: 'sess-latest',
        openid: 'U1',
        messageId: 'm1',
      }),
    );
    const sentBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sentBody.sessionId).toBe('sess-latest');
    expect(botMock.sendC2CMessage.mock.calls[0][1]).not.toContain('接近上限');
  });

  it('无引用 + 仲裁 new → /api/hello 不带 sessionId（开新会话），回执告知旧会话保留', async () => {
    dbMock.getLatestQqSessionIdForOpenid.mockResolvedValue('sess-latest');
    arbiterMock.decideSession.mockResolvedValue({
      action: 'new',
      method: 'llm',
      confidence: 0.9,
      reason: '全新话题',
      contextUsage: usage(0.2),
    });
    await handleQqEvent(textEvent(), { baseUrl: 'http://localhost:3000' });

    const sentBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sentBody.sessionId).toBeUndefined();
    const ack = botMock.sendC2CMessage.mock.calls[0][1];
    expect(ack).toContain('已为你开启新会话');
    expect(ack).toContain('旧会话保留');
    expect(lastUpdate()[1]).toEqual({ status: 'processed', sessionId: 'sess-new' });
  });

  it('上下文 ≥95% 且 continue → 回执里提示用户（可回复「新会话」，旧会话保留）', async () => {
    dbMock.getLatestQqSessionIdForOpenid.mockResolvedValue('sess-latest');
    arbiterMock.decideSession.mockResolvedValue({
      action: 'continue',
      method: 'llm',
      confidence: 0.7,
      reason: '还在续聊',
      contextUsage: usage(0.96),
    });
    await handleQqEvent(textEvent(), { baseUrl: 'http://localhost:3000' });

    const ack = botMock.sendC2CMessage.mock.calls[0][1];
    expect(ack).toContain('接近上限');
    expect(ack).toContain('新会话');
    expect(ack).toContain('旧会话保留');
    // 仍继续在原 session
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).sessionId).toBe('sess-latest');
  });

  it('显式「新会话」命令 → 直接建新 session 并回提示，不跑 Agent', async () => {
    dbMock.getLatestQqSessionIdForOpenid.mockResolvedValue('sess-old');
    await handleQqEvent(textEvent({ content: '新会话' }), { baseUrl: 'http://localhost:3000' });

    expect(createSessionMock).toHaveBeenCalledWith({ title: '新会话' });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(arbiterMock.decideSession).not.toHaveBeenCalled();
    const ack = botMock.sendC2CMessage.mock.calls[0][1];
    expect(ack).toContain('已开启新会话');
    expect(ack).toContain('旧会话保留');
    expect(lastUpdate()[1]).toEqual({ status: 'processed', sessionId: 'sess-fresh' });
    expect(arbiterMock.recordSessionDecision).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'new', method: 'rule', sessionId: 'sess-fresh' }),
    );
  });
});

describe('handleQqEvent —— /api/hello 409 session busy（竞态兜底）', () => {
  it('409 → 再回一条 busy 提示（seq=2），status=busy', async () => {
    dbMock.getLatestQqSessionIdForOpenid.mockResolvedValue('sess-latest');
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: '该会话有任务正在运行，请稍候再试', code: 'SESSION_BUSY' }), {
        status: 409,
        headers: { 'content-type': 'application/json' },
      }),
    );
    await handleQqEvent(textEvent(), { baseUrl: 'http://localhost:3000' });

    // ack seq=1 + busy 提示 seq=2
    expect(botMock.sendC2CMessage).toHaveBeenCalledTimes(2);
    const busy = botMock.sendC2CMessage.mock.calls[1];
    expect(busy[1]).toContain('还在处理中');
    expect(busy[3]).toEqual({ msgId: 'm1', msgSeq: 2 });
    expect(lastUpdate()[1]).toEqual({ status: 'busy' });
  });
});
