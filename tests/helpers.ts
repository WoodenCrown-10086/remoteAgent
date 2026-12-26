import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * 测试用临时 SQLite（每文件独立）。必须在动态 import '@/db/db' 之前调用
 * —— db.ts 在模块加载时读取 process.env.DATABASE_URL。
 */
export function makeTempDb(prefix = 'code-agent-test') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix + '-'));
  const file = path.join(dir, 'test.db');
  process.env.DATABASE_URL = file;
  return {
    dir,
    file,
    cleanup() {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    },
  };
}
