import { initDb } from '@/db/db';
import { adminUnauthorized, isAdminRequest } from '@/lib/admin-auth';
import { createMethodologyDef, listMethodologyDefs } from '@/agent/platform/repo';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  if (!isAdminRequest(req)) return adminUnauthorized();
  await initDb();
  const methodologies = await listMethodologyDefs();
  return Response.json({ methodologies });
}

export async function POST(req: Request) {
  if (!isAdminRequest(req)) return adminUnauthorized();
  await initDb();
  const body = await req.json().catch(() => ({}));
  const name = String(body.name || '').trim();
  if (!name) return Response.json({ error: 'name 必填' }, { status: 400 });
  const methodology = await createMethodologyDef({
    name,
    description: String(body.description ?? ''),
    content: String(body.content ?? ''),
  });
  console.log(`[admin] 新建 methodology: ${name}`);
  return Response.json({ methodology });
}
