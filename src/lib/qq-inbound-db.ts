import { and, desc, eq, isNotNull } from 'drizzle-orm';
import { v4 as uuid } from 'uuid';
import { getDb } from '@/db/db';
import * as schema from '@/db/schema';
import type { QQMessageRow } from '@/db/schema';

/**
 * qq_messages 的存取：入站消息去重、状态更新、QQ 用户 → 会话映射。
 */

/** 插入一条入站消息；已存在（重复推送）返回 false */
export async function insertQqInboundMessage(input: {
  id: string;
  eventType?: string;
  openid?: string;
  username?: string;
  messageType?: number;
  text?: string;
  parts?: unknown;
  raw?: unknown;
  msgIdx?: string;
  refMsgIdx?: string;
}): Promise<boolean> {
  const db = getDb();
  const now = new Date().toISOString();
  const rows = await db
    .insert(schema.qqMessages)
    .values({
      id: input.id,
      eventType: input.eventType ?? 'C2C_MESSAGE_CREATE',
      openid: input.openid ?? null,
      username: input.username ?? null,
      messageType: input.messageType ?? 0,
      text: input.text ?? '',
      parts: JSON.stringify(input.parts ?? []),
      raw: JSON.stringify(input.raw ?? null),
      msgIdx: input.msgIdx ?? null,
      refMsgIdx: input.refMsgIdx ?? null,
      status: 'received',
      sessionId: null,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing()
    .returning({ id: schema.qqMessages.id });
  return rows.length > 0;
}

export async function updateQqInboundMessage(
  id: string,
  patch: { status?: string; sessionId?: string | null },
): Promise<void> {
  const db = getDb();
  const data: Partial<QQMessageRow> = { updatedAt: new Date().toISOString() };
  if (patch.status !== undefined) data.status = patch.status;
  if (patch.sessionId !== undefined) data.sessionId = patch.sessionId;
  await db.update(schema.qqMessages).set(data).where(eq(schema.qqMessages.id, id));
}

export async function getQqInboundMessage(id: string): Promise<QQMessageRow | null> {
  const db = getDb();
  const rows = await db.select().from(schema.qqMessages).where(eq(schema.qqMessages.id, id)).limit(1);
  return rows[0] ?? null;
}

/** 同 QQ 用户最近一条已绑定 session 的入站消息 → 用于续聊（同一 openid 复用会话） */
export async function getLatestQqSessionIdForOpenid(openid: string): Promise<string | null> {
  const db = getDb();
  const rows = await db
    .select({ sessionId: schema.qqMessages.sessionId })
    .from(schema.qqMessages)
    .where(and(eq(schema.qqMessages.openid, openid), isNotNull(schema.qqMessages.sessionId)))
    .orderBy(desc(schema.qqMessages.createdAt))
    .limit(1);
  return rows[0]?.sessionId ?? null;
}

// ── 出站消息（记录 ref_idx → session 映射，用于 QQ「引用消息」定位会话）──

export async function insertQqOutboundMessage(input: {
  refIdx?: string | null;
  qqMsgId?: string | null;
  openid?: string | null;
  sessionId?: string | null;
  agentSlug?: string | null;
  kind?: string;
  content?: string;
}): Promise<void> {
  const db = getDb();
  await db.insert(schema.qqOutboundMessages).values({
    id: uuid(),
    refIdx: input.refIdx ?? null,
    qqMsgId: input.qqMsgId ?? null,
    openid: input.openid ?? null,
    sessionId: input.sessionId ?? null,
    agentSlug: input.agentSlug ?? null,
    kind: input.kind ?? 'final',
    content: input.content ? input.content.slice(0, 4000) : null,
    createdAt: new Date().toISOString(),
  });
}

/**
 * QQ 引用消息的 ref_msg_idx → 会话。
 *  1) 先查我们发出的消息（qq_outbound_messages.ref_idx，来自发送接口响应的 ext_info.ref_idx）
 *  2) 没命中则查入站消息的 msg_idx（用户引用的是用户自己之前的话）
 */
export async function findSessionByQuoteIndex(refMsgIdx: string): Promise<string | null> {
  if (!refMsgIdx) return null;
  const db = getDb();
  const out = await db
    .select({ sessionId: schema.qqOutboundMessages.sessionId })
    .from(schema.qqOutboundMessages)
    .where(eq(schema.qqOutboundMessages.refIdx, refMsgIdx))
    .limit(1);
  if (out[0]?.sessionId) return out[0].sessionId;

  const inbound = await db
    .select({ sessionId: schema.qqMessages.sessionId })
    .from(schema.qqMessages)
    .where(eq(schema.qqMessages.msgIdx, refMsgIdx))
    .limit(1);
  return inbound[0]?.sessionId ?? null;
}
