import { signCallbackValidation, verifyEventSignature } from '@/lib/qq-bot-sign';
import { handleQqEvent } from '@/lib/qq-inbound';

export const dynamic = 'force-dynamic';

/**
 * QQ 机器人 Webhook 回调（POST）
 * - op=13：回调地址验证 → 返回 { plain_token, signature }（Ed25519，签名=sign(event_ts+plain_token)）
 * - op=0 ：事件推送 → **严格验签** → 异步处理（C2C_MESSAGE_CREATE → text → Agent → 被动回复）
 */
export async function POST(req: Request) {
  // 回调验签用的密钥是「签名密钥 / Bot Secret」，与换 token 的 AppSecret 是两个不同值。
  // 优先读 QQ_BOT_SIGN_SECRET（签名密钥），未配置时回退 QQ_BOT_APP_SECRET。
  const secret = process.env.QQ_BOT_SIGN_SECRET || process.env.QQ_BOT_APP_SECRET;
  if (!secret) {
    return Response.json(
      { error: 'QQ_BOT_SIGN_SECRET / QQ_BOT_APP_SECRET 未配置' },
      { status: 500 },
    );
  }

  const rawBody = await req.text();

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return Response.json({ error: '无效 JSON' }, { status: 400 });
  }

  const p = payload as {
    op?: number;
    t?: string;
    d?: { plain_token?: unknown; event_ts?: unknown };
  };

  // ── 回调地址验证 ──
  if (p?.op === 13) {
    const plainToken = p?.d?.plain_token;
    const eventTs = p?.d?.event_ts;
    if (!plainToken || !eventTs) {
      return Response.json({ error: '缺少 plain_token / event_ts' }, { status: 400 });
    }
    const signature = signCallbackValidation(secret, String(eventTs), String(plainToken));
    return Response.json({ plain_token: String(plainToken), signature });
  }

  // ── 事件推送 ──
  if (p?.op === 0) {
    const signature = req.headers.get('x-signature-ed25519') || '';
    const timestamp = req.headers.get('x-signature-timestamp') || '';

    // 严格验签：缺签名 / 验签失败一律拒绝
    if (!signature || !timestamp || !verifyEventSignature(secret, timestamp, rawBody, signature)) {
      console.warn('[qqbot] ⚠️ 事件签名验证失败，拒绝请求');
      return Response.json({ error: 'invalid signature' }, { status: 401 });
    }

    // 立刻回 200，避免 QQ 平台等待超时重推；真正的处理在后台 Promise 里
    let baseUrl: string | undefined;
    try {
      baseUrl = new URL('/api/hello', req.url).toString();
    } catch {
      /* ignore */
    }
    void handleQqEvent(payload, { baseUrl }).catch((e) =>
      console.error('[qqbot] 入站事件处理异常:', e?.message || e),
    );

    console.log(`[qqbot] 收到已验签事件: ${p.t || '(none)'}`);
    return Response.json({ ok: true });
  }

  return Response.json({ ok: true });
}
