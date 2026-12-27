import { isAdminRequest, adminUnauthorized } from '@/lib/admin-auth';
import { llmGate } from '@/agent/llm-gate';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/llm-gate
 * 查看 LlmGate 实时状态（需要 admin 登录 cookie）：
 *   inflight / queueLength / cooldownRemainingMs / counters / waitMs(p50/p95) / inflightList
 */
export async function GET(req: Request) {
  if (!isAdminRequest(req)) return adminUnauthorized();
  return Response.json(llmGate.stats());
}
