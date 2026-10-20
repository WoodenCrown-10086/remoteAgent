import { initDb, getInterviewSettings, saveInterviewSettings } from '@/db/db';

export const dynamic = 'force-dynamic';

// 面试看板 Base URL（同一台服务器一般填 http://127.0.0.1）
const INTERVIEW_API_BASE = process.env.INTERVIEW_API_BASE || 'http://127.0.0.1';

/**
 * GET /api/interview-settings — 读取当前面试提醒配置（apiKey 不回传，只回是否已配置）
 */
export async function GET() {
  await initDb();
  const s = await getInterviewSettings();
  return Response.json({
    configured: !!s?.apiKey,
    username: s?.username ?? '',
    reminderHour: s?.reminderHour ?? 9,
    remindDayBefore: s ? s.remindDayBefore === 1 : true,
    remindSameDay: s ? s.remindSameDay === 1 : true,
    enabled: s ? s.enabled === 1 : false,
  });
}

/**
 * POST /api/interview-settings — 保存配置
 * body: { username, password, reminderHour, remindDayBefore, remindSameDay, enabled }
 * - password 非空：用账号密码去面试看板换 API Key（密码不落库，只存 Key）
 * - password 留空：保留已存的 Key（允许只改提醒时间/开关）
 */
export async function POST(req: Request) {
  await initDb();
  const body = (await req.json().catch(() => ({}))) as {
    username?: string;
    password?: string;
    reminderHour?: number;
    remindDayBefore?: boolean;
    remindSameDay?: boolean;
    enabled?: boolean;
  };

  const username = (body.username ?? '').toString().trim();
  const password = (body.password ?? '').toString();
  const reminderHour = Number.isInteger(body.reminderHour) && (body.reminderHour as number) >= 0 && (body.reminderHour as number) <= 23
    ? (body.reminderHour as number)
    : 9;
  const remindDayBefore = body.remindDayBefore !== false;
  const remindSameDay = body.remindSameDay !== false;
  const enabled = body.enabled === true;

  const existing = await getInterviewSettings();
  let apiKey = existing?.apiKey ?? '';

  // 密码填了就重新换 Key
  if (password) {
    if (!username) {
      return Response.json({ error: '请输入面试看板账号' }, { status: 400 });
    }
    try {
      const res = await fetch(`${INTERVIEW_API_BASE}/api/auth/api-key`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = (await res.json().catch(() => ({}))) as { apiKey?: string; error?: string };
      if (!res.ok || !data.apiKey) {
        return Response.json(
          { error: data.error || `获取 API Key 失败（HTTP ${res.status}）` },
          { status: 400 },
        );
      }
      apiKey = data.apiKey;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return Response.json({ error: `无法连接面试看板：${msg}` }, { status: 502 });
    }
  } else if (!apiKey) {
    return Response.json({ error: '请先填写账号密码以获取 API Key' }, { status: 400 });
  }

  await saveInterviewSettings({
    username: username || existing?.username || '',
    apiKey,
    reminderHour,
    remindDayBefore,
    remindSameDay,
    enabled,
  });

  return Response.json({ ok: true });
}
