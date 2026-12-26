import { NextResponse } from 'next/server';
import { ADMIN_COOKIE, adminSessionValue, getAdminToken } from '@/lib/admin-auth';

export const dynamic = 'force-dynamic';

/** POST /api/admin/login { token } → 设置 httpOnly admin_session cookie */
export async function POST(req: Request) {
  if (!getAdminToken()) {
    return NextResponse.json(
      {
        error:
          '服务端未设置 ADMIN_TOKEN。请在 .env.local / .env.production 中添加 ADMIN_TOKEN=<你的口令> 并重启服务。',
      },
      { status: 503 },
    );
  }
  const body = await req.json().catch(() => ({}));
  const token = typeof body.token === 'string' ? body.token : '';
  if (!token || token !== getAdminToken()) {
    return NextResponse.json({ error: 'ADMIN_TOKEN 不正确' }, { status: 401 });
  }
  const value = adminSessionValue()!;
  const res = NextResponse.json({ ok: true });
  res.cookies.set(ADMIN_COOKIE, value, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 7 * 24 * 3600,
  });
  return res;
}
