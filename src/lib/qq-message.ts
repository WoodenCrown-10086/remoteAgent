/**
 * QQ 入站消息规范化（C2C_MESSAGE_CREATE 等）。
 *
 * QQ 的消息格式很杂：文本、引用消息（message_type=103）、ARK 卡片(3)、戳一戳(104)、
 * 附件（图片/语音/视频/文件，attachments[].content_type）。这里把它们统一解析成
 * `QQMessagePart[]`，**非文字部分也保留**（url / 内容类型 / asr 文本 / 原始数据），
 * 供以后扩展（图片理解、语音转写等）；当前只把 text 部分交给 Agent。
 *
 * 参考：https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/c2c_message_create.html
 */

export interface QQTextPart {
  type: 'text';
  text: string;
}
export interface QQImagePart {
  type: 'image';
  url?: string;
  contentType?: string;
  filename?: string;
  width?: number;
  height?: number;
  size?: number;
}
export interface QQVoicePart {
  type: 'voice';
  url?: string;
  wavUrl?: string;
  asrText?: string;
  contentType?: string;
  size?: number;
}
export interface QQVideoPart {
  type: 'video';
  url?: string;
  contentType?: string;
  filename?: string;
  size?: number;
}
export interface QQFilePart {
  type: 'file';
  url?: string;
  filename?: string;
  contentType?: string;
  size?: number;
}
export interface QQFacePart {
  type: 'face';
  /** 原始表情标记，如 <faceType=1,faceId="1",ext="..."/> */
  raw: string;
}
export interface QQArkPart {
  type: 'ark';
  arkType?: string;
  arkName?: string;
  prompt?: string;
  fields?: Record<string, unknown>;
}
export interface QQNudgePart {
  type: 'nudge';
  action?: string;
}
export interface QQQuotePart {
  type: 'quote';
  content?: string;
  messageType?: number;
}
export interface QQUnknownPart {
  type: 'unknown';
  messageType?: number;
  raw?: unknown;
}

export type QQMessagePart =
  | QQTextPart
  | QQImagePart
  | QQVoicePart
  | QQVideoPart
  | QQFilePart
  | QQFacePart
  | QQArkPart
  | QQNudgePart
  | QQQuotePart
  | QQUnknownPart;

export interface QQInboundMessage {
  msgId: string;
  eventType: string;
  openid?: string;
  username?: string;
  messageType: number;
  /** 原始 content 字段 */
  content: string;
  /** 提取出的纯文本（多个 text part 拼接）—— 当前 Agent 只处理这个 */
  text: string;
  /** 规范化后的所有 part（含非文字，保留兼容） */
  parts: QQMessagePart[];
  hasNonText: boolean;
  /** QQ message_scene.ext 的 msg_idx（本条消息的索引，可被引用） */
  msgIdx?: string;
  /** QQ message_scene.ext 的 ref_msg_idx（本条消息引用的消息索引） */
  refMsgIdx?: string;
  timestamp?: string;
  raw: unknown;
}

const PART_LABEL: Record<string, string> = {
  image: '图片',
  voice: '语音',
  video: '视频',
  file: '文件',
  face: '表情',
  ark: '卡片消息',
  nudge: '戳一戳',
  quote: '引用消息',
  unknown: '其他消息',
};

/** 文字里的表情内联标签，如 <faceType=1,faceId="1",ext="..."/> */
const FACE_TAG_RE = /<faceType=[^>]*>/gi;

function splitTextAndFaces(content: string): QQMessagePart[] {
  const out: QQMessagePart[] = [];
  let last = 0;
  FACE_TAG_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = FACE_TAG_RE.exec(content)) !== null) {
    if (m.index > last) {
      const t = content.slice(last, m.index);
      if (t) out.push({ type: 'text', text: t });
    }
    out.push({ type: 'face', raw: m[0] });
    last = m.index + m[0].length;
  }
  if (last < content.length) {
    const t = content.slice(last);
    if (t) out.push({ type: 'text', text: t });
  }
  return out;
}

function mapAttachment(a: any): QQMessagePart {
  const ct = String(a?.content_type || '').toLowerCase();
  if (ct.startsWith('image')) {
    return {
      type: 'image',
      url: a?.url,
      contentType: a?.content_type,
      filename: a?.filename,
      width: a?.width,
      height: a?.height,
      size: a?.size,
    };
  }
  if (ct === 'voice' || ct.startsWith('voice/')) {
    return {
      type: 'voice',
      url: a?.url,
      wavUrl: a?.voice_wav_url,
      asrText: a?.asr_refer_text,
      contentType: a?.content_type,
      size: a?.size,
    };
  }
  if (ct.startsWith('video')) {
    return {
      type: 'video',
      url: a?.url,
      contentType: a?.content_type,
      filename: a?.filename,
      size: a?.size,
    };
  }
  return {
    type: 'file',
    url: a?.url,
    filename: a?.filename,
    contentType: a?.content_type,
    size: a?.size,
  };
}

/** 把 C2C_MESSAGE_CREATE 的 d 字段规范化 */
export function normalizeC2CMessage(
  d: any,
  eventType = 'C2C_MESSAGE_CREATE',
): QQInboundMessage {
  const messageType = typeof d?.message_type === 'number' ? d.message_type : 0;
  const content = typeof d?.content === 'string' ? d.content : '';
  const parts: QQMessagePart[] = [];

  if (messageType === 0 || messageType === 103) {
    // 普通文本 / 引用消息（引用内容放在 msg_elements，主 content 仍是用户文字）
    if (content) parts.push(...splitTextAndFaces(content));
    if (messageType === 103 && Array.isArray(d?.msg_elements)) {
      const q: any = d.msg_elements[0];
      if (q) {
        parts.push({
          type: 'quote',
          content: typeof q.content === 'string' ? q.content : undefined,
          messageType: typeof q.message_type === 'number' ? q.message_type : undefined,
        });
      }
    }
  } else if (messageType === 3) {
    // ARK 卡片（小程序、图文 H5、视频分享…）
    const ark = d?.ark_data || {};
    parts.push({
      type: 'ark',
      arkType: ark.ark_type,
      arkName: ark.ark_name,
      prompt: ark.prompt,
      fields: ark.fields,
    });
  } else if (messageType === 104) {
    parts.push({ type: 'nudge', action: d?.nudge?.action });
  } else {
    parts.push({ type: 'unknown', messageType, raw: d?.message_type });
  }

  if (Array.isArray(d?.attachments)) {
    for (const a of d.attachments) parts.push(mapAttachment(a));
  }

  const text = parts
    .filter((p): p is QQTextPart => p.type === 'text')
    .map((p) => p.text)
    .join('')
    .trim();

  // message_scene.ext: ["msg_idx=REFIDX_...", "ref_msg_idx=REFIDX_...", ...]
  let msgIdx: string | undefined;
  let refMsgIdx: string | undefined;
  const ext = Array.isArray(d?.message_scene?.ext) ? d.message_scene.ext : [];
  for (const kv of ext) {
    if (typeof kv !== 'string') continue;
    const i = kv.indexOf('=');
    if (i < 0) continue;
    const k = kv.slice(0, i).trim();
    const v = kv.slice(i + 1).trim();
    if (!v) continue;
    if (k === 'msg_idx') msgIdx = v;
    else if (k === 'ref_msg_idx') refMsgIdx = v;
  }

  return {
    msgId: typeof d?.id === 'string' ? d.id : '',
    eventType,
    openid: d?.author?.user_openid || d?.author?.id || undefined,
    username: d?.author?.username || undefined,
    messageType,
    content,
    text,
    parts,
    hasNonText: parts.some((p) => p.type !== 'text'),
    msgIdx,
    refMsgIdx,
    timestamp: typeof d?.timestamp === 'string' ? d.timestamp : undefined,
    raw: d,
  };
}

/** 非文字 part 的中文类型列表（去重），用于回提示/日志 */
export function summarizeUnsupportedParts(parts: QQMessagePart[]): string {
  const kinds = Array.from(
    new Set(parts.filter((p) => p.type !== 'text').map((p) => PART_LABEL[p.type] || p.type)),
  );
  return kinds.join('、');
}
