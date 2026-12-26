import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FALLBACK_MODEL_ID, describeModelRouting, resolveModelId } from '@/agent/model-router';

const KEYS = [
  'AGENT_MODEL',
  'AGENT_MODEL_CODING',
  'AGENT_MODEL_CODER',
  'AGENT_MODEL_CODING_CODER',
  'AGENT_MODEL_DATA_REPORT',
  'AGENT_MODEL_DATA_REPORT_DATA_ANALYST',
  'AGENT_MODEL_DATA_ANALYST',
];

let saved: Record<string, string | undefined> = {};

beforeEach(() => {
  saved = {};
  for (const k of KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
});

afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe('resolveModelId —— 模型路由优先级', () => {
  it('没有任何 env 时回退默认 deepseek-v4-flash', () => {
    expect(resolveModelId({ capabilityId: 'coding', role: 'coder' })).toBe(FALLBACK_MODEL_ID);
    expect(FALLBACK_MODEL_ID).toBe('deepseek-v4-flash');
  });

  it('explicit（角色定义里的 model 字段）优先级最高', () => {
    process.env.AGENT_MODEL_CODING_CODER = 'env-model';
    expect(
      resolveModelId({ capabilityId: 'coding', role: 'coder', explicit: 'explicit-model' }),
    ).toBe('explicit-model');
  });

  it('优先级：CAP_ROLE > ROLE > CAP > AGENT_MODEL', () => {
    process.env.AGENT_MODEL = 'global';
    process.env.AGENT_MODEL_CODING = 'cap';
    process.env.AGENT_MODEL_CODER = 'role';
    process.env.AGENT_MODEL_CODING_CODER = 'cap-role';
    const ctx = { capabilityId: 'coding', role: 'coder' };

    expect(resolveModelId(ctx)).toBe('cap-role');
    delete process.env.AGENT_MODEL_CODING_CODER;
    expect(resolveModelId(ctx)).toBe('role');
    delete process.env.AGENT_MODEL_CODER;
    expect(resolveModelId(ctx)).toBe('cap');
    delete process.env.AGENT_MODEL_CODING;
    expect(resolveModelId(ctx)).toBe('global');
  });

  it('角色名 / 能力名会规范化成 env key（data-analyst → DATA_ANALYST）', () => {
    process.env.AGENT_MODEL_DATA_REPORT_DATA_ANALYST = 'm1';
    expect(resolveModelId({ capabilityId: 'data-report', role: 'data-analyst' })).toBe('m1');
  });

  it('capability 级 env 也能生效（AGENT_MODEL_DATA_REPORT）', () => {
    process.env.AGENT_MODEL_DATA_REPORT = 'cap-model';
    expect(resolveModelId({ capabilityId: 'data-report', role: 'data-reviewer' })).toBe(
      'cap-model',
    );
  });

  it('空白 env 被忽略', () => {
    process.env.AGENT_MODEL = '   ';
    expect(resolveModelId({ capabilityId: 'coding', role: 'coder' })).toBe(FALLBACK_MODEL_ID);
  });

  it('describeModelRouting 返回 main + 每个角色的模型', () => {
    process.env.AGENT_MODEL_CODER = 'coder-model';
    const table = describeModelRouting('coding', ['coder', 'reviewer']);
    expect(table.main).toBe(FALLBACK_MODEL_ID);
    expect(table.coder).toBe('coder-model');
    expect(table.reviewer).toBe(FALLBACK_MODEL_ID);
  });
});
