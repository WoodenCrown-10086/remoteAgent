import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sendC2CMessage } from '@/lib/qq-bot';

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

const creds = { appId: 'app-unit-test-send', appSecret: 'secret-unit' };

function mockQQApi() {
  fetchMock.mockImplementation(async (url: string) => {
    if (String(url).includes('getAppAccessToken')) {
      return new Response(JSON.stringify({ access_token: 'tok-1', expires_in: 7200 }), { status: 200 });
    }
    return new Response(JSON.stringify({ id: 'msg-id-1', ext_info: { ref_idx: 'REF_OUT_1' } }), {
      status: 200,
    });
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockQQApi();
});

describe('sendC2CMessage', () => {
  it('带 msgId/msgSeq → 被动回复 body 包含 msg_id + msg_seq', async () => {
    const sent = await sendC2CMessage('OPENID_X', '你好', creds, { msgId: 'MID_1', msgSeq: 2 });
    expect(sent.id).toBe('msg-id-1');
    expect(sent.ext_info?.ref_idx).toBe('REF_OUT_1');
    const call = fetchMock.mock.calls.find((c) => String(c[0]).includes('/v2/users/'));
    expect(call).toBeDefined();
    expect(String(call![0])).toBe('https://api.bot.qq.com/v2/users/OPENID_X/messages');
    const init = call![1];
    expect(init.headers.Authorization).toBe('QQBot tok-1');
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ content: '你好', msg_type: 0, msg_id: 'MID_1', msg_seq: 2 });
  });

  it('不带 options → 主动消息，body 无 msg_id / msg_seq', async () => {
    await sendC2CMessage('OPENID_X', '主动通知', creds);
    const call = fetchMock.mock.calls.find((c) => String(c[0]).includes('/v2/users/'));
    const body = JSON.parse(call![1].body);
    expect(body).toMatchObject({ content: '主动通知', msg_type: 0 });
    expect(body.msg_id).toBeUndefined();
    expect(body.msg_seq).toBeUndefined();
  });

  it('msgId 不带 msgSeq 时默认 msg_seq=1', async () => {
    await sendC2CMessage('OPENID_X', 'x', creds, { msgId: 'MID_2' });
    const call = fetchMock.mock.calls.find((c) => String(c[0]).includes('/v2/users/'));
    expect(JSON.parse(call![1].body).msg_seq).toBe(1);
  });

  it('超长内容截断到 1800 左右', async () => {
    await sendC2CMessage('OPENID_X', 'a'.repeat(2500), creds);
    const call = fetchMock.mock.calls.find((c) => String(c[0]).includes('/v2/users/'));
    const body = JSON.parse(call![1].body);
    expect(body.content.length).toBeLessThan(1900);
    expect(body.content).toContain('内容过长已截断');
  });

  it('QQ 返回 err_code 非 0 → 抛错', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes('getAppAccessToken')) {
        return new Response(JSON.stringify({ access_token: 'tok-1', expires_in: 7200 }), { status: 200 });
      }
      return new Response(JSON.stringify({ err_code: 40054005, message: '消息被去重' }), { status: 200 });
    });
    await expect(sendC2CMessage('OPENID_X', 'hello', creds)).rejects.toThrow(/消息被去重/);
  });
});
