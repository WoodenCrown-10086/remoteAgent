// QQ 机器人（QQ 开放平台）主动消息发送
// 官方文档：https://bot.q.qq.com/wiki/develop/api-v2/
// 流程：POST /app/getAppAccessToken 取 token（7200s）→ Authorization: QQBot {token} 发消息

const QQ_BOT_BASE = 'https://api.bot.qq.com';

export interface QQBotCreds {
  appId?: string;
  appSecret?: string;
}

interface CachedToken {
  token: string;
  expireAt: number;
}

// 按 appId 缓存 token（不同机器人不同凭证）
const tokenCache = new Map<string, CachedToken>();

/** 获取机器人 access_token（优先传入凭据，回退环境变量；按 appId 缓存，7200s 有效，提前 60s 刷新） */
export async function getAccessToken(creds?: QQBotCreds): Promise<string> {
  const appId = creds?.appId || process.env.QQ_BOT_APP_ID;
  const appSecret = creds?.appSecret || process.env.QQ_BOT_APP_SECRET;
  if (!appId || !appSecret) {
    throw new Error('QQ_BOT_APP_ID / QQ_BOT_APP_SECRET 未配置');
  }

  const cached = tokenCache.get(appId);
  if (cached && Date.now() < cached.expireAt) {
    return cached.token;
  }

  const res = await fetch(`${QQ_BOT_BASE}/app/getAppAccessToken`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ appId, clientSecret: appSecret }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    message?: string;
  };

  if (!res.ok || !data.access_token) {
    throw new Error(`获取 QQ access_token 失败: ${data.message || `HTTP ${res.status}`}`);
  }

  const expiresIn = data.expires_in || 7200;
  tokenCache.set(appId, {
    token: data.access_token,
    expireAt: Date.now() + (expiresIn - 60) * 1000,
  });
  return data.access_token;
}

/** QQ 文本消息长度上限（约 2000 字符，留安全余量） */
const MAX_CONTENT_LEN = 1800;

export interface SendC2COptions {
  /** 被动回复：来自 C2C_MESSAGE_CREATE 的 d.id（60 分钟内有效，最多回复 4 次） */
  msgId?: string;
  /** 与 msgId 联合使用：同一 msgId 的不同回复要递增 seq（默认 1） */
  msgSeq?: number;
}

/** 发送接口返回：id / timestamp / ext_info.ref_idx（ref_idx = 这条消息的「消息索引」，可被引用） */
export interface QQSendResponse {
  id?: string;
  timestamp?: string;
  ext_info?: { ref_idx?: string };
}

/**
 * 发送单聊文本消息。
 *  - 默认是主动消息（不带 msg_id）
 *  - 带 msgId 时是「被动回复」（回复用户刚发来的消息，60 分钟内有效，同一 msgId 最多 4 次）
 * @param openid 接收者 user_openid（与机器人建立过会话后才能拿到）
 * @param content 消息正文（超长自动截断）
 * @param creds 可选：机器人凭据，缺省时使用环境变量
 * @param options 可选：被动回复的 msg_id / msg_seq
 */
export async function sendC2CMessage(
  openid: string,
  content: string,
  creds?: QQBotCreds,
  options?: SendC2COptions,
): Promise<QQSendResponse> {
  if (!content.trim()) {
    throw new Error('消息内容为空');
  }

  const token = await getAccessToken(creds);
  const text =
    content.length > MAX_CONTENT_LEN
      ? `${content.slice(0, MAX_CONTENT_LEN)}…（内容过长已截断）`
      : content;

  const res = await fetch(`${QQ_BOT_BASE}/v2/users/${openid}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `QQBot ${token}`,
      'Content-Type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify({
      content: text,
      msg_type: 0,
      ...(options?.msgId ? { msg_id: options.msgId, msg_seq: options.msgSeq ?? 1 } : {}),
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    err_code?: number;
    message?: string;
    id?: string;
    timestamp?: string;
    ext_info?: { ref_idx?: string };
  };

  if (!res.ok || (data.err_code !== undefined && data.err_code !== 0)) {
    throw new Error(`发送 QQ 消息失败: ${data.message || `HTTP ${res.status}`}`);
  }

  return { id: data.id, timestamp: data.timestamp, ext_info: data.ext_info };
}
