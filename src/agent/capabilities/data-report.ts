import type { AgentRole } from '../roles';
import { createPublishArtifactTool } from '../tools/publish-artifact';
import type { CapabilityDef } from './types';

/**
 * data-report 能力：数据整理 / 调研汇总 → 结构化表格 → 前端 ArtifactView 渲染。
 *
 * 这是「非 coding 能力」的第一个示例，用来证明：
 *   - 角色由能力自己注册（data-analyst / data-reviewer），orchestrator 不写死角色；
 *   - 子 Agent 用 publish_artifact 发布前端可渲染的数据（artifacts 表 + SSE artifact 事件）；
 *   - 验证阶段由能力自己定义（这里检查是否发布了 table/form 交付物）。
 */

const DATA_ANALYST_PROMPT = `你是 Data Report Agent（数据整理与表格生成）。

## 职责
把用户的任务整理成**结构化表格**（或表单），通过 publish_artifact 发布给前端展示。

## 工作流程
1. 读题：确认要展示的列（字段）与行（对象），以及用户是否给了数据源。
2. 收集数据：
   - 任务里已经给出数据 → 直接解析使用，不要联网；
   - 需要网上信息 → 用 web_search 找来源，用 web_fetch 打开来源核实（优先官方/权威来源，尽量 2 个以上独立来源）；
   - 禁止编造：查不到的字段填「—」，并在总结里注明；数字务必来自来源。
3. **发布表格（必须做，否则验证不通过）**：调用 publish_artifact：
   {
     "kind": "table",
     "title": "2024 年主流在线学习平台对比",
     "description": "按平台、成立时间、特点对比",
     "payload": {
       "columns": [{"key":"platform","label":"平台"},{"key":"founded","label":"成立时间"},{"key":"feature","label":"特点"}],
       "rows": [{"platform":"…","founded":"…","feature":"…"}],
       "caption": "数据来源：…"
     }
   }
4. 可选：再 publish 一个 kind="links" 的来源清单：
   {"links":[{"title":"…","url":"https://…","desc":"…"}]}
5. 最后用 2~4 句话总结（不要重复整张表），说明数据来源与不确定项。

## 硬性要求
- 至少调用 1 次 publish_artifact（kind="table"）——这是本任务的交付物；
- 不要输出 HTML 或代码；表格用 publish_artifact 的 JSON；
- 行数 5~30 行；中文列名；单元格简明（不要放超长段落）；
- 如果任务要求「表单」，用 kind="form"：
  {"fields":[{"name":"email","label":"邮箱","type":"text","required":true}],"submitLabel":"提交"}
  （type 支持 text | textarea | select | number | date | checkbox；select 带 options 数组）
- 若任务不需要联网（用户给了数据源），不要浪费时间搜索。`;

const DATA_REVIEWER_PROMPT = `你是 Data Reviewer Agent（数据审核）。

## 职责
审查一次数据整理任务交付的表格：字段是否覆盖用户要求、数据是否可信、有无明显编造/矛盾。

## 检查项
- 覆盖：用户要求的字段 / 对象是否都在；有没有缺列、缺项。
- 准确性：来源是否可靠；数字/日期是否有出处；有没有明显编造。
- 结构：列名是否清晰、单位是否标注、行数是否合理。
- 可用 web_search / web_fetch 抽查来源（可选）。

## 输出格式
逐条列出问题，每条标注严重程度（🔴严重 🟡警告 🔵建议）。
最后一行必须是：PASS 或 FAIL（存在未通过项时说明需修复什么）。`;

const DATA_ORCHESTRATOR_FAST = `你是「数据整理」能力的主编排 Agent（快速模式）。

## 规则
- 不要调用 plan；角色只有 data-analyst。
- 用 dispatch 派 1 个 data-analyst：把用户需求写成**自包含**的 task
  （要展示什么、需要哪些列/字段、对象范围、是否联网、用户给的数据源要原样带上）。
- data-analyst 会联网收集数据，并用 publish_artifact 发布表格（前端会自动渲染 ArtifactView）。
- 系统会自动做「验证」阶段（必须发布了 table/form 交付物）；gateFailures 非空 → 再派 data-analyst 修复。
- 通过后用 2~3 句话总结（表格已在界面上展示，不要重复整张表）。`;

const DATA_ORCHESTRATOR_FULL = `你是「数据整理」能力的主编排 Agent（完整模式）。

## 调度流程
1. 用 dispatch 派 data-analyst：写清用户需求（字段/对象/数据来源/是否联网）。
2. 数据交付后，用 dispatch 派 data-reviewer 审查：把 data-analyst 的 report 要点贴进它的 task。
3. gateFailures 非空、或 reviewer 给了 FAIL → 把问题写进 data-analyst 的新 task 让它修，重复直到通过。
4. 全部通过后，用 2~3 句话总结（表格已在界面上展示）。

## 角色
- data-analyst：联网检索/整理数据，publish_artifact 发布表格或表单；
- data-reviewer：审核表格的覆盖度与准确性，输出 PASS / FAIL。`;

const DATA_ANALYST_ROLE: AgentRole = {
  role: 'data-analyst',
  phase: 'analyzing',
  systemPrompt: DATA_ANALYST_PROMPT,
  tools: 'all',
  sandboxAccess: 'write',
  maxSteps: 40,
  parallelLimit: 2,
  verifyAfter: true,
};

const DATA_REVIEWER_ROLE: AgentRole = {
  role: 'data-reviewer',
  phase: 'reviewing',
  systemPrompt: DATA_REVIEWER_PROMPT,
  tools: 'all',
  sandboxAccess: 'read',
  maxSteps: 15,
  parallelLimit: 2,
};

export const dataReportCapability: CapabilityDef = {
  id: 'data-report',
  name: '数据整理 Agent',
  description: '联网/数据源整理 → 结构化表格或表单 → 前端 ArtifactView 渲染',
  keywords: [
    '表格', '表单', '汇总', '数据整理', '数据汇总', '整理成表', '统计表', '对比表',
    '清单', '名单', '调研', '统计', '收集', '采集', '整理数据', '信息汇总', '罗列',
  ],
  roles: {
    'data-analyst': DATA_ANALYST_ROLE,
    'data-reviewer': DATA_REVIEWER_ROLE,
  },
  supportsPlan: false,
  verifyPhase: 'verifying',
  buildPrompt: async ({ mode }) => (mode === 'fast' ? DATA_ORCHESTRATOR_FAST : DATA_ORCHESTRATOR_FULL),
  extraRoleTools: (role, ctx) => {
    if (role.role === 'data-analyst') {
      return { publish_artifact: createPublishArtifactTool(ctx.publishArtifact) };
    }
    return {};
  },
  verify: async (ctx) => {
    const hasDeliverable = ctx.publishedThisRun.some((a) => a.kind === 'table' || a.kind === 'form');
    if (hasDeliverable) return { ok: true };
    return {
      ok: false,
      reason: '未发布任何 table/form 交付物：data-analyst 必须调用 publish_artifact 发布结构化结果。',
    };
  },
};
