import { initDb } from '@/db/db';
import { adminUnauthorized, isAdminRequest } from '@/lib/admin-auth';
import { listToolDefs, insertToolDefIfMissing } from '@/agent/platform/repo';
import { BUILTIN_TOOLS } from '@/agent/platform/builtin-tools';

export const dynamic = 'force-dynamic';

/** GET /api/admin/tools — 工具目录（builtin 工具 seed 自代码里的 ToolSpec） */
export async function GET(req: Request) {
  if (!isAdminRequest(req)) return adminUnauthorized();
  await initDb();
  const tools = await listToolDefs();
  return Response.json({ tools });
}

/** POST /api/admin/tools — 重新同步内置工具目录（补上新增的 builtin spec） */
export async function POST(req: Request) {
  if (!isAdminRequest(req)) return adminUnauthorized();
  await initDb();
  for (const t of BUILTIN_TOOLS) await insertToolDefIfMissing(t);
  const tools = await listToolDefs();
  return Response.json({ tools });
}
