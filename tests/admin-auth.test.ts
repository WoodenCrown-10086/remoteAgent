import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { adminSessionValue, getAdminToken, isAdminRequest } from '@/lib/admin-auth';

let saved: string | undefined;

beforeEach(() => {
  saved = process.env.ADMIN_TOKEN;
  delete process.env.ADMIN_TOKEN;
});

afterEach(() => {
  if (saved === undefined) delete process.env.ADMIN_TOKEN;
  else process.env.ADMIN_TOKEN = saved;
});

function reqWithCookie(cookie?: string): Request {
  return new Request('http://localhost/api/admin/agents', {
    headers: cookie ? { cookie } : {},
  });
}

describe('admin-auth', () => {
  it('未设置 ADMIN_TOKEN 时：getAdminToken/adminSessionValue 都是 null，任何请求都未授权', () => {
    expect(getAdminToken()).toBeNull();
    expect(adminSessionValue()).toBeNull();
    expect(isAdminRequest(reqWithCookie('admin_session=whatever'))).toBe(false);
  });

  it('ADMIN_TOKEN 会 trim（空白 token 视为未设置）', () => {
    process.env.ADMIN_TOKEN = '  my-token  ';
    expect(getAdminToken()).toBe('my-token');
    process.env.ADMIN_TOKEN = '   ';
    expect(getAdminToken()).toBeNull();
  });

  it('cookie 值 = sha256(固定盐 + token)，不是明文 token', () => {
    process.env.ADMIN_TOKEN = 'secret-123';
    const expected = crypto
      .createHash('sha256')
      .update('agent-admin-session:secret-123')
      .digest('hex');
    expect(adminSessionValue()).toBe(expected);
    expect(adminSessionValue()).not.toBe('secret-123');
  });

  it('isAdminRequest 正确校验 cookie', () => {
    process.env.ADMIN_TOKEN = 'secret-123';
    const v = adminSessionValue()!;

    expect(isAdminRequest(reqWithCookie(`admin_session=${v}`))).toBe(true);
    expect(isAdminRequest(reqWithCookie(`other=1; admin_session=${v}; x=2`))).toBe(true);
    expect(isAdminRequest(reqWithCookie('admin_session=wrong'))).toBe(false);
    expect(isAdminRequest(reqWithCookie())).toBe(false);
  });

  it('改 ADMIN_TOKEN 后，旧 cookie 失效', () => {
    process.env.ADMIN_TOKEN = 'token-a';
    const old = adminSessionValue()!;
    expect(isAdminRequest(reqWithCookie(`admin_session=${old}`))).toBe(true);

    process.env.ADMIN_TOKEN = 'token-b';
    expect(isAdminRequest(reqWithCookie(`admin_session=${old}`))).toBe(false);
  });
});
