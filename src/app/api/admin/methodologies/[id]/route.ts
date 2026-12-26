import { initDb } from '@/db/db';
import { adminUnauthorized, isAdminRequest } from '@/lib/admin-auth';
import {
  deleteMethodologyDef,
  getMethodologyDef,
  updateMethodologyDef,
} from '@/agent/platform/repo';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

export async function PUT(req: Request, ctx: Ctx) {
  if (!isAdminRequest(req)) return adminUnauthorized();
  await initDb();
  const { id } = await ctx.params;
  const existing = await getMethodologyDef(id);
  if (!existing) return Response.json({ error: 'methodology 不存在' }, { status: 404 });

  const body = await req.json().catch(() => ({}));
  const patch: Partial<{ name: string; description: string; content: string }> = {};
  if (body.name !== undefined) {
    const name = String(body.name).trim();
    if (!name) return Response.json({ error: 'name 不能为空' }, { status: 400 });
    patch.name = name;
  }
  if (body.description !== undefined) patch.description = String(body.description);
  if (body.content !== undefined) patch.content = String(body.content);

  const methodology = await updateMethodologyDef(id, patch);
  return Response.json({ methodology });
}

export async function DELETE(req: Request, ctx: Ctx) {
  if (!isAdminRequest(req)) return adminUnauthorized();
  await initDb();
  const { id } = await ctx.params;
  const ok = await deleteMethodologyDef(id);
  if (!ok) return Response.json({ error: 'methodology 不存在' }, { status: 404 });
  return Response.json({ ok: true });
}
