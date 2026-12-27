import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeTempDb } from './helpers';

let tmp: ReturnType<typeof makeTempDb>;
let mod: typeof import('@/lib/task-manager');

beforeAll(async () => {
  tmp = makeTempDb('task-manager-claim');
  mod = await import('@/lib/task-manager');
});

afterAll(() => tmp.cleanup());

describe('taskManager.tryClaim（/api/hello session 互斥的原子占位）', () => {
  it('第一次占位 true；并发第二次 false；releaseClaim 后可再占', () => {
    const id = 'sess-claim-1';
    const tm = mod.taskManager;
    expect(tm.get(id)).toBeNull();
    expect(tm.tryClaim(id)).toBe(true);
    expect(tm.get(id)).toBe('running');
    expect(tm.tryClaim(id)).toBe(false); // 第二次被拒
    tm.releaseClaim(id);
    expect(tm.get(id)).toBe('aborted');
    expect(tm.tryClaim(id)).toBe(true); // 释放后可以重新占
    tm.releaseClaim(id);
  });

  it('两个不同 session 互不影响', () => {
    const tm = mod.taskManager;
    expect(tm.tryClaim('sess-claim-A')).toBe(true);
    expect(tm.tryClaim('sess-claim-B')).toBe(true);
    tm.releaseClaim('sess-claim-A');
    tm.releaseClaim('sess-claim-B');
  });
});
