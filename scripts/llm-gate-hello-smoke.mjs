#!/usr/bin/env node
/**
 * /api/hello + LlmGate runtime smoke：
 *  1) 正常发一个 fast 任务（会走 router LLM + main stream → gate counters 增长）
 *  2) 收到 init（sessionId）后立刻对同一 session 发第二个请求 → 应 409 SESSION_BUSY
 *
 * 用法: node scripts/llm-gate-hello-smoke.mjs ["用一句话回答：1+1 等于几？"]
 */
const BASE = process.env.QQ_LOCAL_BASE || 'http://localhost:3000';
const prompt = process.argv[2] || '用一句话回答：1+1 等于几？';

const res = await fetch(`${BASE}/api/hello`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ prompt, mode: 'fast' }),
});
console.log('hello →', res.status, res.headers.get('content-type'));

const reader = res.body.getReader();
const dec = new TextDecoder();
let pending = '';
let sessionId = null;
let second = null;
let text = '';
let types = {};

while (true) {
  const { done, value } = await reader.read();
  if (done) break;
  pending += dec.decode(value, { stream: true });
  let idx;
  while ((idx = pending.indexOf('\n')) >= 0) {
    const line = pending.slice(0, idx);
    pending = pending.slice(idx + 1);
    if (!line.startsWith('data: ')) continue;
    let ev;
    try {
      ev = JSON.parse(line.slice(6));
    } catch {
      continue;
    }
    types[ev.type] = (types[ev.type] || 0) + 1;
    if (ev.type === 'init') {
      sessionId = ev.sessionId;
      console.log('init sessionId =', sessionId);
      if (!second) {
        second = fetch(`${BASE}/api/hello`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ prompt: 'second concurrent', mode: 'fast', sessionId }),
        }).then(async (r) => ({ status: r.status, body: await r.text() }));
      }
    }
    if (ev.type === 'text' && typeof ev.content === 'string') text += ev.content;
    if (ev.type === 'error') console.log('SSE error:', ev.error);
  }
}

console.log('SSE types:', JSON.stringify(types));
console.log('text:', text.replace(/\s+/g, ' ').slice(0, 200));
if (second) {
  const s = await second;
  console.log('second concurrent →', s.status, s.body.slice(0, 200));
} else {
  console.log('!! no init → no second request');
}
