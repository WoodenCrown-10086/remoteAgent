import type { Sandbox } from '@e2b/code-interpreter';
import { createAllSandboxTools, createReadSkillTool } from '@/agent/tools';
import { createPublishArtifactTool } from '@/agent/tools/publish-artifact';
import type { BuiltinToolDef } from './types';

/**
 * 内置工具目录（ToolSpec 的种子）。
 *
 * 这些都是「依赖 Agent 运行时环境」的 builtin：实现只有一份（tools/*.ts 的工厂），
 * 通过 buildPromptAgentTools(toolIds, ctx) 在每次 Run 用本次 RunContext（sandbox 等）实例化。
 * 属于 runtime-bound，不是 MCP。
 */
export const BUILTIN_TOOLS: BuiltinToolDef[] = [
  {
    id: 'read_file',
    name: 'read_file',
    description: '读取沙箱内指定文件的内容（relative 或绝对路径）',
    capabilities: ['fs.read'],
    requires: ['sandbox'],
  },
  {
    id: 'write_file',
    name: 'write_file',
    description: '在沙箱内创建或覆盖文件',
    capabilities: ['fs.write'],
    requires: ['sandbox'],
  },
  {
    id: 'edit_file',
    name: 'edit_file',
    description: '对沙箱内文件做 old_string → new_string 的精准编辑',
    capabilities: ['fs.write'],
    requires: ['sandbox'],
  },
  {
    id: 'execute_command',
    name: 'execute_command',
    description: '在沙箱里执行 Shell 命令（可 background 起服务）',
    capabilities: ['shell.exec'],
    requires: ['sandbox'],
  },
  {
    id: 'grep_search',
    name: 'grep_search',
    description: '在沙箱中搜索文本（定位代码/文件）',
    capabilities: ['fs.read'],
    requires: ['sandbox'],
  },
  {
    id: 'list_files',
    name: 'list_files',
    description: '列出沙箱中的目录结构',
    capabilities: ['fs.read'],
    requires: ['sandbox'],
  },
  {
    id: 'web_search',
    name: 'web_search',
    description: '联网搜索（Bing HTML，返回标题/URL/摘要）',
    capabilities: ['network'],
    requires: ['sandbox'],
  },
  {
    id: 'web_fetch',
    name: 'web_fetch',
    description: '在沙箱内抓取网页/API 文本',
    capabilities: ['network'],
    requires: ['sandbox'],
  },
  {
    id: 'get_service_url',
    name: 'get_service_url',
    description: '获取沙箱内某端口对外可访问的 E2B 公网 URL（https://...e2b.app）',
    capabilities: ['network'],
    requires: ['sandbox'],
  },
  {
    id: 'screenshot',
    name: 'screenshot',
    description: '对沙箱里运行中的页面截图（需要模板里有 playwright）',
    capabilities: ['browser'],
    requires: ['sandbox'],
  },
  {
    id: 'read_skill',
    name: 'read_skill',
    description: '按名字加载一个 Skill 的完整内容（渐进披露：先看清单，需要时再读全文）',
    capabilities: [],
    requires: [],
  },
  {
    id: 'publish_artifact',
    name: 'publish_artifact',
    description:
      '发布结构化交付物给前端 ArtifactView 渲染（table / form / markdown / links / kv）',
    capabilities: ['artifact'],
    requires: [],
  },
];

export interface PromptAgentToolContext {
  sandbox: Sandbox;
  publishArtifact: (input: any) => Promise<{ id: string; kind: string; title: string }>;
}

/**
 * 「ToolSpec + Executor 运行时绑定」：
 * 同一份 builtin 实现（createAllSandboxTools）被多个 Agent 复用；
 * 这里按 agent 版本绑定的 toolId 列表，用本次 run 的 ctx 实例化。
 */
export function buildPromptAgentTools(
  toolIds: string[],
  ctx: PromptAgentToolContext,
): Record<string, any> {
  const all = createAllSandboxTools(ctx.sandbox) as Record<string, any>;
  const selected: Record<string, any> = {};
  for (const id of toolIds || []) {
    if (id === 'read_skill') {
      selected.read_skill = createReadSkillTool();
    } else if (id === 'publish_artifact') {
      selected.publish_artifact = createPublishArtifactTool(ctx.publishArtifact);
    } else if (all[id]) {
      selected[id] = all[id];
    }
  }
  return selected;
}
