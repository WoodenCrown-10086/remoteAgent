/**
 * MVP 验证：管理员通过 Admin API 新建 skill + Agent（report-designer）——不发版、不重启。
 * 运行：node eval/mvp-admin-demo.mjs
 */
const BASE = process.env.EVAL_BASE_URL || 'http://localhost:3000';
const TOKEN = process.env.ADMIN_TOKEN || 'agent-admin-2026-mvp';

async function j(url, opts = {}) {
  const res = await fetch(url, opts);
  const txt = await res.text();
  let data;
  try {
    data = JSON.parse(txt);
  } catch {
    data = txt;
  }
  return { res, data };
}

const login = await j(`${BASE}/api/admin/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ token: TOKEN }),
});
if (!login.res.ok) {
  console.error('login failed', login.data);
  process.exit(1);
}
const cookie = login.res.headers.getSetCookie()[0].split(';')[0];
const H = { 'content-type': 'application/json', cookie };

// 1) methodology id
const m = await j(`${BASE}/api/admin/methodologies`, { headers: { cookie } });
const reportMethod = (m.data.methodologies || []).find((x) => x.name === '数据报表设计规范');
console.log('methodology:', reportMethod?.id, reportMethod?.name);

// 2) skill beautiful-report
let skills = (await j(`${BASE}/api/admin/skills`, { headers: { cookie } })).data.skills || [];
let skill = skills.find((s) => s.name === 'beautiful-report');
if (!skill) {
  const body = `# 精美数据报表规范

## 结构（自上而下）
1. 标题 + 一句话结论
2. KPI 卡片：3~4 个最重要数字（带单位、同比）
3. 对比表格：列 ≤ 6，行 ≤ 10
4. 洞察（3 条：现象 → 原因 → 建议）
5. 来源

## 视觉
- 数字千分位；百分比保留 1 位小数
- 表格列名带单位（如「营收（亿元）」）
- 缺失值用「—」

## 交付
用 publish_artifact 分别发布 kind="kv"(KPI 卡片)、"table"(对比)、"markdown"(洞察)。`;
  const created = await j(`${BASE}/api/admin/skills`, {
    method: 'POST',
    headers: H,
    body: JSON.stringify({
      name: 'beautiful-report',
      description: '精美数据报表的排版与视觉规范',
      triggers: '做 KPI 报表 / 仪表盘时',
      body,
    }),
  });
  if (!created.res.ok) {
    console.error('create skill failed', created.data);
    process.exit(1);
  }
  skill = created.data.skill;
  console.log('skill created:', skill.name, skill.id);
} else {
  console.log('skill exists:', skill.name, skill.id);
}

// 3) agent report-designer
let agents = (await j(`${BASE}/api/admin/agents`, { headers: { cookie } })).data.agents || [];
let agent = agents.find((a) => a.slug === 'report-designer');

const payload = {
  slug: 'report-designer',
  name: '报表设计师 Agent',
  description:
    '把数据设计成精美的可视化 KPI 报表/仪表盘：KPI 卡片、对比表格、洞察结论、来源。适合「精美/可视化/仪表盘/报表设计」类需求。',
  keywords: ['可视化报表', '仪表盘', 'KPI 报表', '报表设计', '精美报表', '一页式报告', '漂亮', '美化'],
  examples: [
    '把这份数据做成一份设计精美的 KPI 仪表盘报告',
    '把普通表格美化成漂亮的可视化报表',
    '帮我设计一个数据看板',
  ],
  tools: ['publish_artifact', 'read_skill', 'web_search'],
  skills: ['beautiful-report'],
  methodologies: reportMethod ? [reportMethod.id] : [],
  systemPrompt: `你是「报表设计师 Agent」。把用户给的数据设计成一份精美的可视化 KPI 报表。

工作步骤：
1. 提炼 3~4 个最重要的 KPI（数字 + 单位），用于 KPI 卡片。
2. 做一张对比表格（列 ≤ 6，带单位）。
3. 写 2~3 条洞察结论（现象 → 原因 → 建议）。
4. 必须用 publish_artifact 发布三类交付物（前端会自动渲染）：
   - kind="kv"：{"items":[{"label":"移动用户（亿户）","value":"10.04"}, ...]}
   - kind="table"：{"columns":[{"key":"company","label":"公司"}...],"rows":[...],"caption":"来源"}
   - kind="markdown"：{"markdown":"## 洞察\\n..."}
5. 最后用 2~3 句话总结（不要重复整张表）。

要求：中文；数字要有单位；查不到的写「—」；必须注明来源（可来自用户输入或你的知识）。不要输出代码。`,
};

if (!agent) {
  const created = await j(`${BASE}/api/admin/agents`, {
    method: 'POST',
    headers: H,
    body: JSON.stringify(payload),
  });
  if (!created.res.ok) {
    console.error('create agent failed', created.data);
    process.exit(1);
  }
  agent = created.data.agent;
  console.log('AGENT CREATED:', agent.slug, agent.id, 'v' + agent.version);
} else {
  console.log('agent exists:', agent.slug, agent.id, 'v' + agent.version);
  // 已存在 → 用 PUT 更新（演示 admin 编辑后续版本 / 补充路由 keywords）
  const upd = await j(`${BASE}/api/admin/agents/${agent.id}`, {
    method: 'PUT',
    headers: H,
    body: JSON.stringify(payload),
  });
  if (!upd.res.ok) {
    console.error('update agent failed', upd.data);
    process.exit(1);
  }
  agent = upd.data.agent;
  console.log('agent updated:', agent.slug, agent.id, 'v' + agent.version);
}

console.log(JSON.stringify({ skill: skill.name, agent: agent.slug, agentId: agent.id, version: agent.version }));
