'use client';

import type { ReactNode } from 'react';
import {
  Bot,
  ClipboardList,
  Code2,
  Search,
  BadgeCheck,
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

/** 阶段 key → 中文名（导出保持不变） */
export const PHASE_LABEL: Record<string, string> = {
  planning: '规划',
  coding: '编码',
  reviewing: '审查',
  evaluating: '评估',
  testing: '测试门禁',
  analyzing: '数据整理',
  researching: '检索',
  verifying: '数据验证',
  done: '完成',
  error: '失败',
};

const ROLE_ICON: Record<string, ReactNode> = {
  main: <Bot size={11} />,
  planner: <ClipboardList size={11} />,
  coder: <Code2 size={11} />,
  reviewer: <Search size={11} />,
  evaluator: <BadgeCheck size={11} />,
  'data-analyst': <Database size={11} />,
  'data-reviewer': <Search size={11} />,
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

interface TrackStep {
  key: string;
  label: string;
}

const CODING_STEPS: TrackStep[] = [
  { key: 'planning', label: '规划' },
  { key: 'coding', label: '编码' },
  { key: 'testing', label: '测试门禁' },
  { key: 'reviewing', label: '审查' },
  { key: 'evaluating', label: '评估' },
];

const DATA_STEPS: TrackStep[] = [
  { key: 'analyzing', label: '数据整理' },
  { key: 'reviewing', label: '数据审核' },
  { key: 'verifying', label: '数据验证' },
];

/**
 * PRISM VEIL 工作线 + 子 Agent 状态。
 * 仅把现有 phase / agents 两个只读状态映射成时间线；不触发、不推断、不改写任何任务状态。
 * 未知阶段不会伪造节点，只仍显示后端传回的子 Agent 信息。
 */
export default function AgentStatusBar({
  agents,
  phase,
  interrupted = false,
}: {
  agents: AgentStatus[];
  phase?: AgentPhase | null;
  interrupted?: boolean;
}) {
  if (!phase && agents.length === 0) return null;

  const hasDataAgents = agents.some(
    (a) => a.agentRole === 'data-analyst' || a.agentRole === 'data-reviewer',
  );
  const dataPhase = phase?.phase === 'analyzing' || phase?.phase === 'verifying';
  const useDataTrack = dataPhase || hasDataAgents;
  const steps = useDataTrack ? DATA_STEPS : CODING_STEPS;

  let currentIndex = -1;
  if (phase) {
    if (phase.phase === 'done') {
      currentIndex = steps.length;
    } else {
      currentIndex = steps.findIndex((s) => s.key === phase.phase);
    }
  }
  const hasTrack = phase && currentIndex !== -1 && phase.phase !== 'error';

  return (
    <div className="v-workline-bar" aria-label="任务阶段与子 Agent">
      <div className="v-workline-top">
        {hasTrack && (
          <ol className="v-workline-track">
            {steps.map((step, i) => {
              const isCurrent =
                currentIndex === i &&
                phase!.phase !== 'done';
              const isFailed = isCurrent && phase!.status === 'failed';
              const isRunning = isCurrent && phase!.status === 'running';
              const isAborted = isCurrent && interrupted;
              const isDone =
                !isAborted &&
                (currentIndex > i ||
                  currentIndex === steps.length ||
                  (isCurrent && phase!.status === 'passed'));
              const cls = isAborted
                ? 'is-current is-aborted'
                : isFailed
                ? 'is-current is-failed'
                : isDone
                  ? 'is-done'
                  : isCurrent
                    ? `is-current${isRunning ? ' is-running' : ''}`
                    : 'is-future';

              return (
                <li key={step.key} className={`v-workline-step ${cls}`}>
                  <div className="v-workline-line">
                    <span className="v-workline-node" aria-hidden="true">
                      {isFailed ? (
                        <XCircle size={9} />
                      ) : isDone ? (
                        <CheckCircle2 size={9} />
                      ) : null}
                    </span>
                    <span className="v-workline-num">{String(i + 1).padStart(2, '0')}</span>
                  </div>
                  <div className="v-workline-copy">
                    <b title={step.label}>{step.label}</b>
                    <small>
                      {isAborted
                        ? '已中止'
                        : isFailed
                        ? '未通过'
                        : isCurrent
                          ? '进行中'
                          : isDone
                            ? '已完成'
                            : '待执行'}
                    </small>
                  </div>
                </li>
              );
            })}
          </ol>
        )}

        {agents.length > 0 && (
          <div className="v-agent-strip" aria-label="子 Agent 状态">
            <span className="v-agent-strip-label">Agents</span>
            {agents.map((a) => (
              <span
                key={a.agentId}
                title={a.task || `${ROLE_LABEL[a.agentRole] || a.agentRole}${a.agentId !== 'main' ? ` · ${a.agentId}` : ''}`}
                className={`v-agent-chip ${
                  a.status === 'running'
                    ? 'is-running'
                    : a.status === 'failed'
                      ? 'is-failed'
                      : 'is-passed'
                }`}
              >
                {ROLE_ICON[a.agentRole] || <Bot size={11} />}
                <span>{ROLE_LABEL[a.agentRole] || a.agentRole}</span>
                {a.agentId !== 'main' && (
                  <span className="v-chip-id">{a.agentId.split('-')[1] ?? ''}</span>
                )}
                {a.status === 'running' && <i className="v-chip-run" aria-label="运行中" />}
              </span>
            ))}
          </div>
        )}
      </div>

      {phase?.detail && (
        <p className="v-phase-detail" title={phase.detail}>{phase.detail}</p>
      )}
    </div>
  );
}
