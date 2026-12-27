/**
 * Next.js instrumentation：服务器启动时执行一次。
 * QQ_TRANSPORT=websocket 时启动 QQ 官方机器人的 WebSocket 常驻监听
 * （平台「事件订阅与回调地址」选 WebSocket 模式时用；无需公网回调地址）。
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (process.env.NEXT_PHASE === 'phase-production-build') return;
  if (process.env.QQ_TRANSPORT !== 'websocket') return;

  try {
    const { startQqWsListener } = await import('@/lib/qqbot-ws');
    startQqWsListener();
  } catch (e: any) {
    console.error('[instrumentation] QQ WS 监听启动失败:', e?.message || e);
  }
}
