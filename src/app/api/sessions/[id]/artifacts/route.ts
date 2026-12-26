import { initDb, getSessionArtifacts } from '@/db/db';

export const dynamic = 'force-dynamic';

/**
 * GET /api/sessions/:id/artifacts — 查询某 session 的结构化交付物（表格/表单/…）
 * 返回：{ artifacts: [{ id, kind, title, description, payload, createdAt }] }
 * 前端 ArtifactView 按 kind 渲染。
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  await initDb();
  const { id } = await params;

  const rows = await getSessionArtifacts(id);
  return Response.json({
    artifacts: rows.map((r) => {
      let payload: unknown = null;
      try {
        payload = JSON.parse(r.payload);
      } catch {
        payload = { raw: r.payload };
      }
      return {
        id: r.id,
        kind: r.kind,
        title: r.title,
        description: r.description,
        payload,
        createdAt: r.createdAt,
      };
    }),
  });
}
