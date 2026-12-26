import { tool } from 'ai';
import { z } from 'zod';

/**
 * publish_artifact —— 子 Agent 发布「结构化交付物」给前端展示。
 *
 * 与 report_artifact 的区别：
 *   - report_artifact(paths)：声明沙箱里的**文件产物**（供门禁校验文件存在）；
 *   - publish_artifact：发布**前端可渲染的数据结构**（表格/表单/markdown/…），
 *     落 artifacts 表并通过 SSE `artifact` 事件推给前端 ArtifactView。
 */

export interface PublishArtifactInput {
  kind: string;
  title: string;
  description?: string;
  payload: Record<string, unknown>;
}

const inputSchema = z.object({
  kind: z
    .enum(['table', 'form', 'markdown', 'links', 'kv'])
    .describe('交付物类型：table=表格，form=表单，markdown=文档，links=来源链接，kv=键值卡片'),
  title: z.string().describe('标题（必填）'),
  description: z.string().optional().describe('一句话说明（可选）'),
  payload: z
    .record(z.string(), z.any())
    .describe('结构化内容，按 kind 的格式（见工具描述里的示例）'),
});

export function createPublishArtifactTool(
  onPublish: (input: PublishArtifactInput) => Promise<unknown> | unknown,
) {
  return tool({
    description:
      '发布一个【前端可渲染的结构化交付物】（ArtifactView 会按 kind 展示）。任务完成前必须调用（数据类能力用）。\n' +
      'kind 与 payload 格式：\n' +
      '• table —— 表格：{"columns":[{"key":"name","label":"名称"},{"key":"price","label":"价格"}],"rows":[{"name":"A","price":"10"}],"caption":"来源说明"}\n' +
      '   （columns 也支持 ["名称","价格"] 简写；rows 也支持 [["A","10"]] 二维数组）\n' +
      '• form —— 在线表单：{"fields":[{"name":"email","label":"邮箱","type":"text","required":true,"placeholder":""},{"name":"type","label":"类型","type":"select","options":["A","B"]}],"submitLabel":"提交"}\n' +
      '   type 支持 text | textarea | select | number | date | checkbox\n' +
      '• markdown —— 文档：{"markdown":"..."}\n' +
      '• links —— 来源链接：{"links":[{"title":"...","url":"https://...","desc":"..."}]}\n' +
      '• kv —— 键值卡片：{"items":[{"label":"...","value":"..."}]}\n' +
      '返回 artifact id；之后前端会即时渲染，并在刷新后恢复。',
    inputSchema,
    execute: async (input) => {
      try {
        const res: any = await onPublish({
          kind: input.kind,
          title: input.title,
          description: input.description,
          payload: (input.payload || {}) as Record<string, unknown>,
        });
        return {
          success: true,
          artifactId: res?.id,
          kind: input.kind,
          title: input.title,
          message: `已发布交付物「${input.title}」（${input.kind}），前端会显示它。`,
        };
      } catch (e: any) {
        return { success: false, message: `发布交付物失败: ${e?.message || e}` };
      }
    },
  });
}
