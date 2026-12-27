#!/usr/bin/env node
/**
 * 本地模拟一条已签名的 QQ C2C_MESSAGE_CREATE 事件 → POST /api/qqbot/callback
 *
 * 用法:
 *   node scripts/qq-simulate-inbound.mjs "你好，帮我写一个 hello world 函数" [openid] [msgId]
 *   node scripts/qq-simulate-inbound.mjs --image            # 纯图片消息（→ 应回「暂不支持」）
 *
 * 签名算法与 src/lib/qq-bot-sign.ts 一致（Ed25519）：
 *   seed = secret 重复到 >=32 字节再截前 32；sig = ed25519.sign(utf8(timestamp + rawBody), seed)
 *
 * 需要 .env.local 里 QQ_BOT_SIGN_SECRET（或回退 QQ_BOT_APP_SECRET）。
 */
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import { ed25519 } from '@noble/curves/ed25519.js';

dotenv.config({ path: '.env.local' });

const BASE = process.env.QQ_LOCAL_BASE || 'http://localhost:3000';
const secret = process.env.QQ_BOT_SIGN_SECRET || process.env.QQ_BOT_APP_SECRET;
if (!secret) {
  console.error('缺少 QQ_BOT_SIGN_SECRET / QQ_BOT_APP_SECRET（在 .env.local）');
  process.exit(1);
}

const args = process.argv.slice(2);
let content = args[0] || '你好';
let openid = args[1] || 'LOCAL_TEST_OPENID';
let msgId = args[2] || `LOCAL_${Date.now()}`;

const ev = {
  op: 0,
  t: 'C2C_MESSAGE_CREATE',
  id: `EVENT_${crypto.randomUUID()}`,
  d: {
    id: msgId,
    content,
    message_type: 0,
    author: { user_openid: openid, username: '本地测试' },
    timestamp: new Date().toISOString(),
    message_scene: { source: 'default', ext: [] },
  },
};

if (content === '--image') {
  ev.d.content = '';
  ev.d.attachments = [
    { url: 'https://example.com/fake.jpg', content_type: 'image/jpeg', width: 100, height: 100, size: 1234 },
  ];
}

function deriveSeed(s) {
  let seed = s;
  while (seed.length < 32) seed = seed + seed;
  return new TextEncoder().encode(seed.slice(0, 32));
}

const raw = JSON.stringify(ev);
const ts = String(Math.floor(Date.now() / 1000));
const sig = Buffer.from(
  ed25519.sign(new TextEncoder().encode(ts + raw), deriveSeed(secret)),
).toString('hex');

const res = await fetch(`${BASE}/api/qqbot/callback`, {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    'x-signature-ed25519': sig,
    'x-signature-timestamp': ts,
  },
  body: raw,
});
console.log('callback →', res.status, await res.text());
console.log({ msgId, openid, content: content || '(non-text)' });
