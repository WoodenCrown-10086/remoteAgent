'use client';

import type { ReactNode } from 'react';
import {
  Bot,
  ClipboardList,
  Code2,
  Search,
  BadgeCheck,
  Loader2,
  CheckCircle2,
  XCircle,
  Database,
} from 'lucide-react';

export interface AgentStatus {
  agentId: string;
  agentRole: string;
  status: 'running' | 'passed' | 'failed';
  task?: string;
}

/** 当前整体阶段（由后端 phase 事件驱动） */
export interface AgentPhase {
  phase: string;
  status: 'running' | 'passed' | 'failed';
  detail?: string;
}

/** 阶段 key → 中文名 */
export const PHASE_LABEL: Record<string, string> = {
  planning: '规划',
  coding: '编码',
  reviewing: '审查',
  evaluating: '评估',
  testing: '测试门禁',
  // 数据整理能力（data-report）的阶段 / 角色
  analyzing: '数据整理',
  researching: '检索',
  verifying: '数据验证',
  done: '完成',
  error: '失败',
};

const ROLE_ICON: Record<string, ReactNode> = {
  main: <Bot size={12} />,
  planner: <ClipboardList size={12} />,
  coder: <Code2 size={12} />,
  reviewer: <Search size={12} />,
  evaluator: <BadgeCheck size={12} />,
  'data-analyst': <Database size={12} />,
  'data-reviewer': <Search size={12} />,
};

const ROLE_LABEL: Record<string, string> = {
  main: '主',
  planner: '规划',
  coder: '编码',
  reviewer: '审查',
  evaluator: '评估',
  'data-analyst': '数据整理',
  'data-reviewer': '数据审核',
};

export default function AgentStatusBar({
  agents,
  phase,
}: {
  agents: AgentStatus[];
  phase?: AgentPhase | null;
}) {
  return (
    <div className="flex items-center gap-1.5 px-2 py-1 border-b bg-gray-50 shrink-0 flex-wrap">
      <span className="text-[10px] text-gray-400 font-medium uppercase tracking-wide">Agents</span>

      {/* 当前阶段（规划 / 编码 / 审查 / 评估 / 测试门禁 / 完成） */}
      {phase && (
        <span
          title={phase.detail}
          className={`flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] border font-medium ${
            phase.status === 'running'
              ? 'bg-indigo-50 text-indigo-600 border-indigo-200'
              : phase.status === 'failed'
                ? 'bg-red-50 text-red-600 border-red-200'
                : 'bg-emerald-50 text-emerald-600 border-emerald-200'
          }`}
        >
          {phase.status === 'running' ? (
            <Loader2 size={10} className="animate-spin" />
          ) : phase.status === 'failed' ? (
            <XCircle size={10} />
          ) : (
            <CheckCircle2 size={10} />
          )}
          阶段：{PHASE_LABEL[phase.phase] || phase.phase}
          {phase.status === 'running'
            ? ' · 进行中'
            : phase.status === 'failed'
              ? ' · 失败'
              : phase.phase === 'done'
                ? ''
                : ' · 通过'}
        </span>
      )}

      {agents.length === 0 && <span className="text-[10px] text-gray-300">（无子 Agent）</span>}
      {agents.map((a) => (
        <span
          key={a.agentId}
          title={a.task}
          className={`flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] border ${
            a.status === 'running'
              ? 'bg-blue-50 text-blue-600 border-blue-200'
              : a.status === 'failed'
                ? 'bg-red-50 text-red-600 border-red-200'
                : 'bg-green-50 text-green-600 border-green-100'
          }`}
        >
          {ROLE_ICON[a.agentRole] || <Bot size={12} />}
          {ROLE_LABEL[a.agentRole] || a.agentRole}
          {a.agentId !== 'main' && (
            <span className="text-gray-400">{a.agentId.split('-')[1] ?? ''}</span>
          )}
          {a.status === 'running' && <Loader2 size={10} className="animate-spin" />}
        </span>
      ))}
    </div>
  );
}
