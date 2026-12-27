#!/usr/bin/env node
/**
 * LlmGate smoke test:
 *   node scripts/llm-gate-smoke.mjs
 *  - 无 cookie 访问 /api/admin/llm-gate → 401
 *  - 用 .env.local 的 ADMIN_TOKEN 登录 → 200 stats
 */
import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });

const BASE = process.env.QQ_LOCAL_BASE || 'http://localhost:3000';
const token = process.env.ADMIN_TOKEN;
if (!token) {
  console.error('缺少 ADMIN_TOKEN');
  process.exit(1);
}

let r = await fetch(`${BASE}/api/admin/llm-gate`);
console.log('no auth →', r.status);

r = await fetch(`${BASE}/api/admin/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ token }),
});
const setCookie = r.headers.get('set-cookie') || '';
console.log('login →', r.status, setCookie ? '(cookie)' : '(NO COOKIE)');
if (!r.ok) {
  console.log(await r.text());
  process.exit(1);
}

const cookie = setCookie.split(';')[0];
r = await fetch(`${BASE}/api/admin/llm-gate`, { headers: { cookie } });
console.log('with auth →', r.status);
const data = await r.json();
console.log(
  JSON.stringify(
    {
      config: data.config,
      inflight: data.inflight,
      queueLength: data.queueLength,
      counters: data.counters,
      waitMs: data.waitMs,
      inflightList: data.inflightList,
    },
    null,
    2,
  ),
);
