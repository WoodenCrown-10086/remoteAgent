import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeTempDb } from './helpers';
import { BUILTIN_TOOLS, buildPromptAgentTools } from '@/agent/platform/builtin-tools';

let tmp: ReturnType<typeof makeTempDb>;
let db: typeof import('@/db/db');
let repo: typeof import('@/agent/platform/repo');
let promptAgent: typeof import('@/agent/platform/prompt-agent');
let skillsMod: typeof import('@/agent/skills');

function fakeCtx() {
  return {
    sandbox: {} as any,
    publishArtifact: async (input: any) => ({ id: 'artifact-mock', kind: input.kind, title: input.title }),
  };
}

beforeAll(async () => {
  tmp = makeTempDb('prompt-agent-test');
  db = await import('@/db/db');
  await db.initDb();
  repo = await import('@/agent/platform/repo');
  promptAgent = await import('@/agent/platform/prompt-agent');
  skillsMod = await import('@/agent/skills');
});

afterAll(() => tmp.cleanup());

describe('BUILTIN_TOOLS catalog', () => {
  it('12 个 builtin 工具、id 唯一、核心工具在列', () => {
    expect(BUILTIN_TOOLS.length).toBe(12);
    const ids = BUILTIN_TOOLS.map((t) => t.id);
    expect(new Set(ids).size).toBe(12);
    for (const id of ['read_file', 'write_file', 'execute_command', 'web_search', 'read_skill', 'publish_artifact']) {
      expect(ids).toContain(id);
    }
    const read = BUILTIN_TOOLS.find((t) => t.id === 'read_file')!;
    expect(read.requires).toContain('sandbox');
    expect(BUILTIN_TOOLS.find((t) => t.id === 'publish_artifact')!.requires).toEqual([]);
  });
});

describe('buildPromptAgentTools —— ToolSpec + Executor 运行时绑定', () => {
  it('只返回 agent 绑定的 tool ids；未知 id 被忽略', () => {
    const tools = buildPromptAgentTools(['read_file', 'write_file', 'unknown_tool'], fakeCtx());
    expect(Object.keys(tools).sort()).toEqual(['read_file', 'write_file']);
  });

  it('同一实现、不同 RunContext → 生成不同的 tool 实例（不是单例）', () => {
    const a = buildPromptAgentTools(['read_file'], fakeCtx());
    const b = buildPromptAgentTools(['read_file'], fakeCtx());
    expect(a.read_file).toBeDefined();
    expect(a.read_file).not.toBe(b.read_file);
  });

  it('read_skill / publish_artifact 能被绑定', () => {
    const tools = buildPromptAgentTools(['read_skill', 'publish_artifact'], fakeCtx());
    expect(Object.keys(tools).sort()).toEqual(['publish_artifact', 'read_skill']);
  });

  it('空列表 → 空 tools', () => {
    expect(buildPromptAgentTools([], fakeCtx())).toEqual({});
  });
});

describe('buildPromptAgentRuntime —— 配置 → prompt/tools/model', () => {
  it('persona + 绑定的方法论全文 + 绑定的 skill 清单 + 只按绑定的 tools + model', async () => {
    await repo.createSkillDef({
      name: 'unit-test-skill',
      description: '单测技能描述',
      body: 'SKILL BODY 123',
      triggers: 'unit test',
    });
    const method = await repo.createMethodologyDef({
      name: 'unit-test-method',
      description: 'd',
      content: 'METHOD CONTENT 456',
    });
    const agent = await repo.createAgentDef({
      slug: 'unit-prompt-agent',
      name: '单测 Prompt Agent',
      description: 'test',
      config: {
        systemPrompt: 'BASE_PERSONA_abc',
        skills: ['unit-test-skill'],
        methodologies: [method.id],
        tools: ['read_file', 'publish_artifact', 'read_skill'],
        model: 'my-test-model',
      },
    });

    const rt = await promptAgent.buildPromptAgentRuntime(agent, fakeCtx());
    expect(rt.systemPrompt).toContain('BASE_PERSONA_abc');
    expect(rt.systemPrompt).toContain('METHOD CONTENT 456'); // 方法论：常驻
    expect(rt.systemPrompt).toContain('unit-test-skill'); // skills：只给清单
    expect(rt.systemPrompt).not.toContain('SKILL BODY 123'); // 不全文注入（read_skill 按需读）
    expect(Object.keys(rt.tools).sort()).toEqual(['publish_artifact', 'read_file', 'read_skill']);
    expect(rt.modelId).toBe('my-test-model');
  });

  it('没绑 methodology / skill / tools 时不会带出来', async () => {
    const agent = await repo.createAgentDef({
      slug: 'unit-prompt-agent-bare',
      name: 'Bare',
      description: '',
      config: { systemPrompt: 'P2' },
    });
    const rt = await promptAgent.buildPromptAgentRuntime(agent, fakeCtx());
    expect(rt.systemPrompt).toBe('P2');
    expect(rt.systemPrompt).not.toContain('METHOD CONTENT 456');
    expect(rt.tools).toEqual({});
    expect(rt.modelId).toBe('deepseek-v4-flash'); // resolveModelId fallback
  });

  it('loadSkills 优先读 DB skill_defs（admin 新建的 skill 能读到）', async () => {
    skillsMod.invalidateSkillCache();
    const skills = await skillsMod.loadSkills();
    expect(skills.some((s) => s.name === 'unit-test-skill')).toBe(true);
    expect(skills.find((s) => s.name === 'unit-test-skill')!.body).toBe('SKILL BODY 123');
  });
});
