// 面试提醒定时任务（独立脚本，由 crontab 每 15 分钟调用一次）
//
// 用法（crontab）：
//   */15 * * * * cd /path/to/remoteAgent && node scripts/interview-reminder.mjs >> data/reminder.log 2>&1
//
// 逻辑：
//   1. 加载 .env.production（脚本独立运行，Next.js 不会自动加载）
//   2. 读 SQLite 里的 interview_settings 配置
//   3. 判断：启用？到了设定的提醒小时？今天还没提醒过？
//   4. 拉面试看板 upcoming → 筛「今天 + 明天」已预约面试
//   5. 拉详情拿面经 → 调 DeepSeek 生成复习建议 → 发 QQ 机器人消息
//   6. 标记今天已提醒，防止重复

import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

// ── 加载 .env.production（最小实现，仅 KEY=VALUE，跳过注释/空行）──
const CWD = process.cwd();
function loadEnvFile(file) {
  try {
    const txt = fs.readFileSync(file, 'utf-8');
    for (const raw of txt.split('\n')) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!(key in process.env)) process.env[key] = val;
    }
  } catch {
    /* .env.production 不存在则忽略 */
  }
}
loadEnvFile(path.join(CWD, '.env.production'));

const DB_PATH = process.env.DATABASE_URL || path.join(CWD, 'data', 'code-agent.db');
const INTERVIEW_BASE = process.env.INTERVIEW_API_BASE || 'http://127.0.0.1';
const DEEPSEEK_KEY = process.env.DEEPSEEK_API_KEY || '';
const DEEPSEEK_MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-v4-flash';
const QQ_APP_ID = process.env.QQ_BOT_APP_ID || '';
const QQ_APP_SECRET = process.env.QQ_BOT_APP_SECRET || '';
const QQ_OPENID = process.env.QQ_BOT_OPENID || '';

function log(...a) {
  console.log(`[interview-reminder ${new Date().toISOString()}]`, ...a);
}

// 用服务器本地时区（阿里云默认 CST=UTC+8）计算今天/明天
function fmtDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}
const today = fmtDate(new Date());
const tomorrow = fmtDate(new Date(Date.now() + 86400000));

// ── 读配置 ──
if (!fs.existsSync(DB_PATH)) {
  log('数据库不存在，跳过');
  process.exit(0);
}
const db = new Database(DB_PATH);
const tableExists = db
  .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='interview_settings'")
  .get();
if (!tableExists) {
  log('interview_settings 表不存在（应用尚未初始化数据库），跳过');
  db.close();
  process.exit(0);
}
const row = db.prepare('SELECT * FROM interview_settings WHERE id = 1').get();
if (!row) {
  log('尚无配置，跳过');
  db.close();
  process.exit(0);
}
if (row.enabled !== 1) {
  log('提醒未启用，跳过');
  db.close();
  process.exit(0);
}
if (!row.api_key) {
  log('未配置面试看板 API Key，跳过');
  db.close();
  process.exit(0);
}
const nowHour = new Date().getHours();
if (nowHour < row.reminder_hour) {
  log(`未到提醒时间（当前 ${nowHour} 点 < 设定 ${row.reminder_hour} 点），跳过`);
  db.close();
  process.exit(0);
}
if (row.last_remind_date === today) {
  log('今天已提醒过，跳过');
  db.close();
  process.exit(0);
}

log(`开始提醒：今天=${today} 明天=${tomorrow}`);

// ── 拉面试列表 ──
let list = [];
try {
  const res = await fetch(`${INTERVIEW_BASE}/api/interviews/upcoming?days=2`, {
    headers: { 'X-API-Key': row.api_key },
  });
  if (!res.ok) {
    log(`面试看板列表接口返回 ${res.status}`);
  } else {
    list = await res.json();
  }
} catch (e) {
  log('拉取面试列表失败:', e.message);
}

const due = (Array.isArray(list) ? list : []).filter((iv) => {
  if (iv.subStatus !== 'scheduled' || !iv.appointmentDate) return false;
  if (row.remind_day_before === 1 && iv.appointmentDate === tomorrow) return true;
  if (row.remind_same_day === 1 && iv.appointmentDate === today) return true;
  return false;
});

log(`待提醒面试 ${due.length} 条`);

for (const iv of due) {
  const label = iv.appointmentDate === today ? '今天' : '明天';
  try {
    // 拉详情拿面经（markdown）
    let markdown = '';
    try {
      const dRes = await fetch(`${INTERVIEW_BASE}/api/interviews/${iv.id}`, {
        headers: { 'X-API-Key': row.api_key },
      });
      if (dRes.ok) {
        const d = await dRes.json();
        markdown = d?.markdown || '';
      }
    } catch (e) {
      log(`拉取 ${iv.id} 详情失败:`, e.message);
    }

    const tips = await generateTips(label, iv, markdown);
    await sendQQ(label, iv, tips);
    log(`已提醒: ${iv.company}（${label}）`);
  } catch (e) {
    log(`提醒失败 ${iv.id}:`, e.message);
  }
}

// 标记今天已提醒（即使中途有单条失败，也标记，避免下个 15 分钟整体重跑造成重复轰炸）
db.prepare(
  'UPDATE interview_settings SET last_remind_date = ?, updated_at = ? WHERE id = 1',
).run(today, new Date().toISOString());
db.close();
log('完成');

// ── 生成复习建议（DeepSeek）──
async function generateTips(label, iv, markdown) {
  if (!DEEPSEEK_KEY) return '（未配置 DeepSeek Key，跳过建议生成）';
  const stage = iv.stageLabel || iv.stage || '面试';
  const note = iv.note ? `（备注：${iv.note}）` : '';
  const prompt =
    `你是一位面试教练。用户${label}有「${iv.company}」的「${stage}」${note}。\n` +
    `以下是该面试的面经：\n${markdown || '（暂无面经）'}\n\n` +
    `请给出 3~5 条针对性复习建议，覆盖技术重点、高频考点、注意事项。要求简洁，每条一句话，用中文，直接输出编号列表，不要多余的话。`;

  const res = await fetch('https://api.deepseek.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${DEEPSEEK_KEY}`,
    },
    body: JSON.stringify({
      model: DEEPSEEK_MODEL,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.3,
      max_tokens: 800,
    }),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`DeepSeek 失败 ${res.status}: ${t.slice(0, 200)}`);
  }
  const data = await res.json();
  return (data?.choices?.[0]?.message?.content || '').trim() || '（生成失败）';
}

// ── 发 QQ 消息 ──
async function sendQQ(label, iv, tips) {
  if (!QQ_APP_ID || !QQ_APP_SECRET || !QQ_OPENID) {
    log('未配置 QQ 机器人，跳过发送');
    return;
  }
  const token = await getQQToken();
  const stage = iv.stageLabel || iv.stage || '面试';
  const note = iv.note ? `（${iv.note}）` : '';
  const content =
    `📅 面试提醒：${label}有「${iv.company} · ${stage}」${note}\n\n` +
    `📝 复习建议：\n${tips}`;
  const res = await fetch(`https://api.bot.qq.com/v2/users/${QQ_OPENID}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `QQBot ${token}`,
      'Content-Type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify({ content: content.slice(0, 1800), msg_type: 0 }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || (data.err_code !== undefined && data.err_code !== 0)) {
    throw new Error(`QQ 发送失败: ${data.message || `HTTP ${res.status}`}`);
  }
}

async function getQQToken() {
  const res = await fetch('https://api.bot.qq.com/app/getAppAccessToken', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ appId: QQ_APP_ID, clientSecret: QQ_APP_SECRET }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(`QQ token 失败: ${data.message || `HTTP ${res.status}`}`);
  }
  return data.access_token;
}
