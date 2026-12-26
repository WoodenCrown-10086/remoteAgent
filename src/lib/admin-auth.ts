import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

/** Admin 控制台鉴权：ADMIN_TOKEN（env）→ 登录后 httpOnly cookie（值为 token 的 sha256）。 */

export const ADMIN_COOKIE = 'admin_session';

export function getAdminToken(): string | null {
  const t = process.env.ADMIN_TOKEN;
  return t && t.trim() ? t.trim() : null;
}

export function adminSessionValue(): string | null {
  const t = getAdminToken();
  if (!t) return null;
  return crypto.createHash('sha256').update(`agent-admin-session:${t}`).digest('hex');
}

/** 给 route handler 用：从 cookie 头判断是否管理员 */
export function isAdminRequest(req: Request): boolean {
  const expected = adminSessionValue();
  if (!expected) return false;
  const cookieHeader = req.headers.get('cookie') || '';
  const m = cookieHeader.match(/(?:^|;\s*)admin_session=([^;]+)/);
  if (!m) return false;
  try {
    return decodeURIComponent(m[1]) === expected;
  } catch {
    return false;
  }
}

/** 给 server component 用 */
export async function isAdminFromCookies(): Promise<boolean> {
  const expected = adminSessionValue();
  if (!expected) return false;
  try {
    const c = await cookies();
    return c.get(ADMIN_COOKIE)?.value === expected;
  } catch {
    return false;
  }
}

/** server component 页面守卫：未登录 → redirect /admin/login */
export async function requireAdminPage(): Promise<void> {
  if (!(await isAdminFromCookies())) redirect('/admin/login');
}

export function adminUnauthorized(): Response {
  return Response.json(
    { error: '未登录或 ADMIN_TOKEN 无效；请先到 /admin/login 登录' },
    { status: 401 },
  );
}
