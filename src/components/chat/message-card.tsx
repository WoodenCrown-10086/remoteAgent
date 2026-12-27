'use client';

import { memo } from 'react';
import MarkdownBlock from './markdown-block';
import ReasoningBlock from './reasoning-block';
import ToolCallCard, { type ToolCallCardProps } from './tool-call-card';

// ── 类型（接口不变） ──

export interface MessageCardItem {
  type: 'text' | 'reasoning' | 'tool';
  content?: string;
  tool?: ToolCallCardProps;
}

export interface MessageCardProps {
  role: 'user' | 'assistant';
  items: MessageCardItem[];
  time?: string;
}

/**
 * 消息展示 · PRISM VEIL 暮色折光
 * 用户是深绯任务便笺，助手是无气泡编辑式正文。
 * memo 深度比较逻辑保持原样，避免流式输出时整棵会话树重渲染。
 */
function MessageCard({ role, items, time }: MessageCardProps) {
  // 兼容旧历史数据缺失/异常时间戳：不把 "Invalid Date" 当成界面文案。
  const safeTime = time && !/invalid/i.test(time) ? time : '';
  if (role === 'user') {
    return (
      <div className="v-msg-user">
        <div className="v-user-note">
          {items.map((item, i) => {
            if (item.type !== 'text') return null;
            return (
              <p key={i}>{item.content || ''}</p>
            );
          })}
          {safeTime && (
            <footer>
              <i aria-hidden="true" />
              {safeTime} · 你
            </footer>
          )}
        </div>
      </div>
    );
  }

  return (
    <article className="v-msg-assistant">
      <div className="v-msg-head">
        <span className="v-agent-seal" aria-hidden="true">P</span>
        <span className="v-msg-who">Coding Agent</span>
        {safeTime && <span className="v-msg-time">{safeTime}</span>}
      </div>
      <div className="v-msg-body">
        {items.map((item, i) => {
          if (item.type === 'text') {
            return <MarkdownBlock key={i} content={item.content || ''} />;
          }
          if (item.type === 'reasoning') {
            return <ReasoningBlock key={i} content={item.content || ''} />;
          }
          if (item.type === 'tool' && item.tool) {
            return <ToolCallCard key={i} {...item.tool} />;
          }
          return null;
        })}
      </div>
    </article>
  );
}

export default memo(MessageCard, (prev, next) => {
  if (prev.role !== next.role || prev.time !== next.time) return false;
  if (prev.items.length !== next.items.length) return false;
  return prev.items.every((item, i) => {
    const n = next.items[i];
    if (item.type !== n.type) return false;
    if (item.content !== n.content) return false;
    if (item.type === 'tool') return item.tool === n.tool;
    return true;
  });
});
