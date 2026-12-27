import { beforeEach, describe, expect, it, vi } from 'vitest';

const handleQqEventMock = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@/lib/qq-inbound', () => ({ handleQqEvent: handleQqEventMock }));

import { POST } from '@/app/api/qqbot/callback/route';
import { signCallbackValidation } from '@/lib/qq-bot-sign';

const SECRET = 'unit-test-secret';
const CALLBACK_URL = 'http://localhost:3000/api/qqbot/callback';

beforeEach(() => {
  process.env.QQ_BOT_SIGN_SECRET = SECRET;
  handleQqEventMock.mockClear();
});

function makeSignedRequest(
  body: unknown,
  opts: { ts?: string; signatureHex?: string | null; withTimestamp?: boolean } = {},
): Request {
  const raw = JSON.stringify(body);
  const ts = opts.ts ?? '1700000000';
  const sig = opts.signatureHex === undefined ? signCallbackValidation(SECRET, ts, raw) : opts.signatureHex;
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (sig !== null) headers['x-signature-ed25519'] = sig;
  if (opts.withTimestamp !== false) headers['x-signature-timestamp'] = ts;
  return new Request(CALLBACK_URL, { method: 'POST', headers, body: raw });
}

function event(op = 0, t = 'C2C_MESSAGE_CREATE', d: any = { id: 'm1', content: 'hi' }) {
  return { op, t, d };
}

describe('QQ 回调：op=13 回调地址验证', () => {
  it('返回 plain_token + 正确 Ed25519 签名', async () => {
    const body = { op: 13, d: { plain_token: 'abc123', event_ts: '1700000000' } };
    const res = await POST(new Request(CALLBACK_URL, { method: 'POST', body: JSON.stringify(body) }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.plain_token).toBe('abc123');
    expect(data.signature).toBe(signCallbackValidation(SECRET, '1700000000', 'abc123'));
    expect(data.signature).toMatch(/^[0-9a-f]{128}$/);
  });

  it('缺 plain_token → 400', async () => {
    const res = await POST(
      new Request(CALLBACK_URL, { method: 'POST', body: JSON.stringify({ op: 13, d: {} }) }),
    );
    expect(res.status).toBe(400);
  });
});

describe('QQ 回调：op=0 事件严格验签', () => {
  it('签名正确 → 200 → 调 handleQqEvent(payload, {baseUrl})', async () => {
    const payload = event();
    const res = await POST(makeSignedRequest(payload));
    expect(res.status).toBe(200);
    expect(handleQqEventMock).toHaveBeenCalledTimes(1);
    const [calledPayload, calledOpts] = handleQqEventMock.mock.calls[0] as any[];
    expect(calledPayload.t).toBe('C2C_MESSAGE_CREATE');
    expect(calledPayload.d.id).toBe('m1');
    expect(calledOpts).toEqual({ baseUrl: 'http://localhost:3000/api/hello' });
  });

  it('签名不对 → 401，且不会处理事件', async () => {
    const payload = event();
    const res = await POST(makeSignedRequest(payload, { signatureHex: 'ab'.repeat(64) }));
    expect(res.status).toBe(401);
    expect(handleQqEventMock).not.toHaveBeenCalled();
  });

  it('缺签名头 → 401', async () => {
    const res = await POST(makeSignedRequest(event(), { signatureHex: null }));
    expect(res.status).toBe(401);
    expect(handleQqEventMock).not.toHaveBeenCalled();
  });

  it('缺 timestamp 头 → 401（即使有 signature 字段）', async () => {
    const payload = event();
    const raw = JSON.stringify(payload);
    const sig = signCallbackValidation(SECRET, '1700000000', raw);
    const res = await POST(
      new Request(CALLBACK_URL, {
        method: 'POST',
        headers: { 'x-signature-ed25519': sig },
        body: raw,
      }),
    );
    expect(res.status).toBe(401);
    expect(handleQqEventMock).not.toHaveBeenCalled();
  });

  it('body 被篡改 → 401', async () => {
    const raw = JSON.stringify(event());
    const ts = '1700000000';
    const sig = signCallbackValidation(SECRET, ts, raw);
    const tampered = raw.replace('"hi"', '"hi there"');
    const res = await POST(
      new Request(CALLBACK_URL, {
        method: 'POST',
        headers: { 'x-signature-ed25519': sig, 'x-signature-timestamp': ts },
        body: tampered,
      }),
    );
    expect(res.status).toBe(401);
    expect(handleQqEventMock).not.toHaveBeenCalled();
  });
});

describe('QQ 回调：其他', () => {
  it('无 QQ_BOT_SIGN_SECRET / APP_SECRET → 500', async () => {
    delete process.env.QQ_BOT_SIGN_SECRET;
    delete process.env.QQ_BOT_APP_SECRET;
    const res = await POST(
      new Request(CALLBACK_URL, { method: 'POST', body: JSON.stringify({ op: 13, d: {} }) }),
    );
    expect(res.status).toBe(500);
  });
});
