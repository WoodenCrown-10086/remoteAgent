import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeTempDb } from './helpers';

let tmp: ReturnType<typeof makeTempDb>;
let db: typeof import('@/db/db');
let qdb: typeof import('@/lib/qq-inbound-db');

beforeAll(async () => {
  tmp = makeTempDb('qq-quote-db-test');
  db = await import('@/db/db');
  await db.initDb();
  qdb = await import('@/lib/qq-inbound-db');
});

afterAll(() => tmp.cleanup());

describe('QQ 引用 → session 的 DB 映射', () => {
  it('出站消息的 ref_idx → 对应 session', async () => {
    await qdb.insertQqOutboundMessage({
      refIdx: 'OUT_REF_1',
      qqMsgId: 'qq-out-1',
      openid: 'U1',
      sessionId: 'S-out',
      agentSlug: 'report-designer',
      kind: 'final',
      content: 'hi',
    });
    expect(await qdb.findSessionByQuoteIndex('OUT_REF_1')).toBe('S-out');
  });

  it('入站消息的 msg_idx → 对应 session（引用用户自己之前的话）', async () => {
    await qdb.insertQqInboundMessage({
      id: 'in-1',
      openid: 'U1',
      text: 'hello',
      parts: [],
      raw: {},
      msgIdx: 'IN_IDX_1',
    });
    const row = await qdb.getQqInboundMessage('in-1');
    expect(row?.msgIdx).toBe('IN_IDX_1');
    await qdb.updateQqInboundMessage('in-1', { sessionId: 'S-in' });
    expect(await qdb.findSessionByQuoteIndex('IN_IDX_1')).toBe('S-in');
  });

  it('未知 ref → null', async () => {
    expect(await qdb.findSessionByQuoteIndex('NOPE_IDX')).toBeNull();
  });

  it('重复的入站消息 id（msgId）被 onConflictDoNothing 去重', async () => {
    expect(await qdb.insertQqInboundMessage({ id: 'dup-1', text: 'x' })).toBe(true);
    expect(await qdb.insertQqInboundMessage({ id: 'dup-1', text: 'x' })).toBe(false);
  });

  it('入站消息的 ref_msg_idx 落库', async () => {
    await qdb.insertQqInboundMessage({
      id: 'in-quote',
      openid: 'U1',
      text: '好的',
      msgIdx: 'NEW_IDX_1',
      refMsgIdx: 'OUT_REF_1',
    });
    const row = await qdb.getQqInboundMessage('in-quote');
    expect(row?.refMsgIdx).toBe('OUT_REF_1');
    expect(row?.msgIdx).toBe('NEW_IDX_1');
  });
});
