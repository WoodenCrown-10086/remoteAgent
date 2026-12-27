import { normalizeC2CMessage, summarizeUnsupportedParts } from './qq-message';
import {
  insertQqInboundMessage,
  updateQqInboundMessage,
  getLatestQqSessionIdForOpenid,
  findSessionByQuoteIndex,
} from './qq-inbound-db';
import { sendC2CMessage } from './qq-bot';
import { taskManager } from './task-manager';
import { createSession } from '@/db/db';
import {
  decideSession,
  isNewSessionCommand,
  recordSessionDecision,
  CONTEXT_NEAR_LIMIT_RATIO,
  type SessionDecision,
} from '@/agent/platform/session-arbiter';

/**
 * QQ Webhook 入站事件处理（C2C_MESSAGE_CREATE）。
 *
 * 流程：
 *   1. 规范化消息（text + parts；非文字类型保留）
 *   2. 用 QQ 消息 id 去重（qq_messages 表主键）
 *   3. 纯非文字消息（图片/语音/表情…）→ 回一条「暂不支持」的提示（数据已保留）
 *   4. 文字消息 → 复用该 openid 上一次的 session（续聊）/ 没有就新建
 *      → 内部 POST /api/hello（带 x-qq-bot-openid / x-qq-msg-id / x-qq-msg-seq）
 *      → 完成后 /api/hello 的 onFinish 用被动回复发结果（buildQqTaskMessage 精简）
 *
 * 注意：由 webhook route 以 fire-and-forget 方式调用（先快速响应 QQ）。
 */

function defaultBaseUrl(): string {
  return process.env.QQ_AGENT_BASE_URL || `http://127.0.0.1:${process.env.PORT || 3000}`;
}

/** 只用被动回复发一句提示（失败只记日志） */
async function reply(openid: string, text: string, msgId: string, msgSeq: number): Promise<void> {
  try {
    await sendC2CMessage(openid, text, undefined, { msgId, msgSeq });
  } catch (e: any) {
    console.error('[qq-inbound] 回复失败:', e?.message || e);
  }
}

export interface HandleQqEventOptions {
  /** 内部调用 /api/hello 的 base url（webhook route 会把当前请求的 origin 传进来） */
  baseUrl?: string;
}

export async function handleQqEvent(payload: any, opts: HandleQqEventOptions = {}): Promise<void> {
  const eventType = String(payload?.t || '');
  if (eventType !== 'C2C_MESSAGE_CREATE') {
    console.log(`[qq-inbound] 忽略事件类型: ${eventType || '(none)'}`);
    return;
  }

  const d = payload?.d || {};
  const msg = normalizeC2CMessage(d, eventType);
  if (!msg.msgId) {
    console.warn('[qq-inbound] 事件没有消息 id，忽略');
    return;
  }

  // 去重：QQ 可能重复推送同一条（同一 msg_id）
  const isNew = await insertQqInboundMessage({
    id: msg.msgId,
    eventType,
    openid: msg.openid,
    username: msg.username,
    messageType: msg.messageType,
    text: msg.text,
    parts: msg.parts,
    raw: d,
    msgIdx: msg.msgIdx,
    refMsgIdx: msg.refMsgIdx,
  });
  if (!isNew) {
    console.log(`[qq-inbound] 重复推送，忽略: ${msg.msgId}`);
    return;
  }

  const openid = msg.openid;
  if (!openid) {
    console.warn('[qq-inbound] 消息没有 author.user_openid，标记 failed');
    await updateQqInboundMessage(msg.msgId, { status: 'failed' });
    return;
  }

  console.log(
    `[qq-inbound] 收到 C2C 消息 id=${msg.msgId} type=${msg.messageType} textLen=${msg.text.length} hasNonText=${msg.hasNonText}`,
  );

  // ── 非文字（或没有文字）→ 暂不支持，但 parts/raw 已落库保留 ──
  if (!msg.text.trim()) {
    const kinds = summarizeUnsupportedParts(msg.parts);
    const replyText = kinds
      ? `收到一条${kinds}消息～ 目前我只支持文字消息（${kinds}等类型已保留记录，后续会支持）。请先用文字告诉我你想做什么。`
      : '这条消息没有文字内容～ 目前我只支持文字消息，请用文字告诉我你想做什么。';
    await reply(openid, replyText, msg.msgId, 1);
    await updateQqInboundMessage(msg.msgId, { status: 'unsupported' });
    console.log(`[qq-inbound] 非文字消息（${kinds || 'empty'}）→ 已回复暂不支持，parts 已保留`);
    return;
  }

  await updateQqInboundMessage(msg.msgId, { status: 'processing' });

  try {
    // 同一 QQ 用户复用上次 session（续聊）；
    // 如果消息「引用」了某条历史消息 → 用被引用消息所属的 session（上下文都在里面）
    const lastSession = await getLatestQqSessionIdForOpenid(openid);
    let targetSession: string | null = null;
    let contextUsage: SessionDecision['contextUsage'] = undefined;
    let openedNewSession = false;

    if (msg.refMsgIdx) {
      const quotedSession = await findSessionByQuoteIndex(msg.refMsgIdx);
      if (quotedSession) {
        targetSession = quotedSession;
        console.log(
          `[qq-inbound] 引用命中 → session=${quotedSession.slice(0, 8)}（ref_msg_idx=${msg.refMsgIdx.slice(0, 24)}…）`,
        );
        await recordSessionDecision({
          openid,
          messageId: msg.msgId,
          action: 'continue',
          method: 'quote',
          reason: '引用消息 → 命中历史 session',
          fromSessionId: lastSession,
          sessionId: quotedSession,
        });
      } else {
        console.log('[qq-inbound] 引用未命中（ref_msg_idx 无对应 session）→ 交给会话仲裁');
      }
    }

    if (!targetSession && lastSession && isNewSessionCommand(msg.text)) {
      // 显式「新会话」命令：创建一个空 session（旧 session 保留），不跑 Agent
      const fresh = await createSession({ title: msg.text.slice(0, 30) || '新会话' });
      await recordSessionDecision({
        openid,
        messageId: msg.msgId,
        action: 'new',
        method: 'rule',
        reason: '用户显式要求开启新会话',
        fromSessionId: lastSession,
        sessionId: fresh.id,
      });
      await updateQqInboundMessage(msg.msgId, { status: 'processed', sessionId: fresh.id });
      await reply(
        openid,
        '好的，已开启新会话～请发送你的问题。（旧会话保留，引用旧消息可回到旧会话）',
        msg.msgId,
        1,
      );
      console.log(`[qq-inbound] 新会话命令 → session=${fresh.id.slice(0, 8)}`);
      return;
    }

    if (!targetSession) {
      // 没有引用（或引用未命中）→ 会话仲裁（内核分类服务）：继续最近 session 还是开新会话
      const decision: SessionDecision = await decideSession({
        prompt: msg.text,
        lastSessionId: lastSession,
        openid,
        messageId: msg.msgId,
      });
      contextUsage = decision.contextUsage;
      if (decision.action === 'continue' && lastSession) {
        targetSession = lastSession;
      } else if (decision.action === 'new' && lastSession) {
        openedNewSession = true;
        console.log(`[qq-inbound] 会话仲裁 → 新会话（${decision.method}：${decision.reason}）`);
      }
      if (decision.contextUsage) {
        console.log(
          `[qq-inbound] 上下文用量 ${decision.contextUsage.totalTokens}/${decision.contextUsage.budget}（${(decision.contextUsage.ratio * 100).toFixed(0)}%）`,
        );
      }
    }

    if (targetSession && taskManager.get(targetSession) === 'running') {
      await reply(openid, '上一条消息还在处理中，请稍等它完成后再发～', msg.msgId, 1);
      await updateQqInboundMessage(msg.msgId, { status: 'busy' });
      return;
    }

    // 先回「收到」（被动回复 seq=1）
    let ack = '收到，正在处理中… 完成后会把结果发给你。';
    if (openedNewSession) ack += '\n（已为你开启新会话，旧会话保留）';
    if (!openedNewSession && contextUsage && contextUsage.ratio >= CONTEXT_NEAR_LIMIT_RATIO) {
      ack += `\n⚠️ 当前会话上下文已用约 ${Math.round(contextUsage.ratio * 100)}%（接近上限）。想换话题可以直接说，或回复「新会话」开启新对话（旧会话保留）。`;
    }
    await reply(openid, ack, msg.msgId, 1);

    // 内部触发 Agent 主流程（等价于前端 POST /api/hello）
    const base = opts.baseUrl || defaultBaseUrl();
    const res = await fetch(new URL('/api/hello', base).toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-qq-bot-openid': openid,
        'x-qq-msg-id': msg.msgId,
        'x-qq-msg-seq': '2', // 结果用 seq=2 被动回复（onFinish 里做）
      },
      body: JSON.stringify({
        prompt: msg.text,
        ...(targetSession ? { sessionId: targetSession } : {}),
        // QQ 场景默认 fast（尽快回复；被动回复窗口 60 分钟）；QQ_AGENT_MODE=full 可改
        mode: process.env.QQ_AGENT_MODE === 'full' ? 'full' : 'fast',
      }),
    });
    if (res.status === 409) {
      // 竞态兜底：刚才的预检通过后、/api/hello 的原子占位被另一个请求抢到 → 回 busy
      console.log('[qq-inbound] /api/hello 409（session busy 竞态）→ 回 busy 提示');
      await reply(openid, '上一条消息还在处理中，请稍等它完成后再发～', msg.msgId, 2);
      await updateQqInboundMessage(msg.msgId, { status: 'busy' });
      return;
    }
    if (!res.ok || !res.body) {
      throw new Error(`/api/hello 返回 HTTP ${res.status}`);
    }

    // 读 SSE 直到任务结束（后台 Promise）；从 init 事件里拿 sessionId 记下来供续聊
    let sessionId: string | null = targetSession;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let pending = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      pending += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, idx);
        pending = pending.slice(idx + 1);
        if (!line.startsWith('data: ')) continue;
        try {
          const ev = JSON.parse(line.slice(6));
          if (ev?.type === 'init' && typeof ev.sessionId === 'string' && ev.sessionId) {
            sessionId = ev.sessionId;
          }
        } catch {
          /* 非 JSON 行忽略 */
        }
      }
    }

    await updateQqInboundMessage(msg.msgId, { status: 'processed', sessionId });
    console.log(`[qq-inbound] 处理完成 msg=${msg.msgId} session=${sessionId?.slice(0, 8)}`);
  } catch (e: any) {
    console.error('[qq-inbound] 处理失败:', e?.message || e);
    await updateQqInboundMessage(msg.msgId, { status: 'failed' }).catch(() => {});
    await reply(openid, '处理这条消息时出了点问题，请稍后再试～', msg.msgId, 2);
  }
}
