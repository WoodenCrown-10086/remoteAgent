import { v4 as uuid } from 'uuid';
import { getDb } from '@/db/db';
import * as schema from '@/db/schema';
import { getCapability } from '@/agent/capabilities';
import { loadSkills, invalidateSkillCache } from '@/agent/skills';
import { BUILTIN_TOOLS } from './builtin-tools';

let seedPromise: Promise<void> | null = null;

/**
 * Agent 平台种子数据（幂等）：tools / skills / methodologies / 2 个内置 Agent。
 * 由 initDb 末尾动态 import 调用（首次 initDb 时执行一次）。
 */
export function ensurePlatformSeeded(): Promise<void> {
  if (!seedPromise) {
    seedPromise = doSeed().catch((e) => {
      seedPromise = null;
      throw e;
    });
  }
  return seedPromise;
}

async function doSeed(): Promise<void> {
  const db = getDb();
  const now = new Date().toISOString();

  // 1) 内置工具 catalog → tool_defs
  const toolRows = await db.select({ id: schema.toolDefs.id }).from(schema.toolDefs).limit(1);
  if (toolRows.length === 0) {
    for (const t of BUILTIN_TOOLS) {
      await db.insert(schema.toolDefs).values({
        id: t.id,
        name: t.name,
        description: t.description,
        capabilities: JSON.stringify(t.capabilities),
        requires: JSON.stringify(t.requires),
        status: 'active',
        createdAt: now,
        updatedAt: now,
      });
    }
    console.log(`[platform seed] tool_defs: ${BUILTIN_TOOLS.length} 个内置工具`);
  }

  // 2) 现有 system-skills markdown → skill_defs
  const skillRows = await db.select({ id: schema.skillDefs.id }).from(schema.skillDefs).limit(1);
  if (skillRows.length === 0) {
    const skills = await loadSkills();
    for (const s of skills) {
      await db.insert(schema.skillDefs).values({
        id: uuid(),
        name: s.name,
        description: s.description || '',
        body: s.body,
        triggers: s.triggers || '',
        version: 1,
        createdAt: now,
        updatedAt: now,
      });
    }
    invalidateSkillCache();
    console.log(`[platform seed] skill_defs: ${skills.length} 个 skill`);
  }

  // 3) 方法论示例
  const mRows = await db.select({ id: schema.methodologyDefs.id }).from(schema.methodologyDefs).limit(1);
  if (mRows.length === 0) {
    const seeds = [
      {
        name: '数据报表设计规范',
        description: '做数据报表/可视化表格时的结构与视觉规范',
        content: `# 数据报表设计规范

1. **先给结论**：报表顶部用 1~3 个 KPI 卡片/一句话总结最重要的发现。
2. **表格结构**：列名用中文并带单位（如「营收（亿元）」）；列不要超过 8 列；行 5~30 行。
3. **数字格式**：千分位；统一小数位；缺失值写「—」并注明。
4. **来源**：每张表必须带 caption 写明数据来源与时间；链接放 links 交付物。
5. **视觉**：不要堆砌原始文字；能用 table/kv 的不要放一大段 markdown。
6. **不确定处要标注**：口径不一致/推算值必须显式说明。`,
      },
      {
        name: '通用交付规范',
        description: '所有 Agent 交付时的通用质量要求',
        content: `# 通用交付规范

- 交付物要可验证：给出文件路径 / 访问地址 / artifact。
- 先给结果，再给必要说明（≤5 条）。
- 不确定的地方明确标注，不要编造。
- 涉及外部数据时给出处链接。
- 用中文回答。`,
      },
    ];
    for (const m of seeds) {
      await db.insert(schema.methodologyDefs).values({
        id: uuid(),
        name: m.name,
        description: m.description,
        content: m.content,
        version: 1,
        createdAt: now,
        updatedAt: now,
      });
    }
    console.log('[platform seed] methodology_defs: 2 条示例');
  }

  // 4) 种子 Agent：CodingAgent / DataReportAgent（engine 指向原 capability 引擎）
  const agentRows = await db.select({ id: schema.agentDefs.id }).from(schema.agentDefs).limit(1);
  if (agentRows.length === 0) {
    const coding = getCapability('coding');
    const data = getCapability('data-report');
    if (coding) {
      await db.insert(schema.agentDefs).values({
        id: uuid(),
        slug: 'coding-agent',
        name: 'Coding Agent',
        description:
          '写代码、改文件、运行命令、做网页/小游戏/脚本、修 bug、部署服务。内置团队：规划 → 编码 → 验证 → 审查 → 评估。',
        status: 'active',
        version: 1,
        config: JSON.stringify({
          engine: 'coding',
          keywords: coding.keywords,
          capabilities: ['coding', 'web-app', 'script', 'bugfix'],
          examples: [
            '帮我写一个待办事项页面',
            '用 React 写一个斗地主小游戏',
            '修复这个 bug',
            '启动一个静态 HTTP 服务',
            '写一个 flatten 函数并加 vitest 单测',
          ],
        }),
        createdAt: now,
        updatedAt: now,
      });
    }
    if (data) {
      await db.insert(schema.agentDefs).values({
        id: uuid(),
        slug: 'data-report-agent',
        name: '数据整理 Agent',
        description:
          '收集/整理数据 → 结构化表格或表单 → 前端 ArtifactView 展示。可联网搜索并给出来源。',
        status: 'active',
        version: 1,
        config: JSON.stringify({
          engine: 'data-report',
          keywords: data.keywords,
          capabilities: ['data-table', 'data-report', 'form'],
          examples: [
            '帮我收集资料并整理一份对比表格',
            '把这份数据汇总成表',
            '做一份在线表单',
            '整理 2024 年三大运营商数据',
          ],
        }),
        createdAt: now,
        updatedAt: now,
      });
    }
    console.log('[platform seed] agent_defs: coding-agent / data-report-agent');
  }
}
