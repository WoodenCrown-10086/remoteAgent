import { tool } from 'ai';
import { z } from 'zod';
import type { Sandbox } from '@e2b/code-interpreter';

const inputSchema = z.object({
  port: z
    .number()
    .int()
    .min(1)
    .max(65535)
    .describe('服务监听的端口号，例如 3000'),
});

/**
 * 获取沙箱内某个端口对外可访问的公网 URL（E2B 自动生成，形如 https://3000-xxxx.e2b.app）。
 *
 * 沙箱里启动的 dev server 打印的是 localhost:3000，但那是容器内部地址，用户访问不到。
 * 这个工具返回 E2B 映射的公网域名，Agent 应把该地址作为最终交付地址报告给用户。
 */
export function createGetServiceUrlTool(sandbox: Sandbox) {
  return tool({
    description:
      '获取沙箱内某个端口对外可访问的公网 URL（E2B 自动生成，形如 https://3000-xxxx.e2b.app）。' +
      '启动 Web 服务后调用此工具（参数传端口号），把返回的 url 作为交付地址报告给用户；' +
      '不要报告 localhost 或 127.0.0.1，那是沙箱内部地址，用户访问不到。',
    inputSchema,
    execute: async ({ port }) => {
      const host = sandbox.getHost(port);
      // e2b 的 getHost() 返回的是不带协议的主机名（如 3000-xxxx.e2b.app），补上 https://
      const url = /^https?:\/\//i.test(host) ? host : `https://${host}`;
      return {
        success: true,
        port,
        url,
        message: `端口 ${port} 的公网访问地址是 ${url}`,
      };
    },
  });
}
