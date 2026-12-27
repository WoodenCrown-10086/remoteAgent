'use client';

import { useState } from 'react';
import { Sparkles, ChevronDown, ChevronRight } from 'lucide-react';

/**
 * 思考过程独立区块 · PRISM VEIL
 * 折叠/展开逻辑不变；用安静的发丝线玻璃条替代 Amber 警告色卡片，
 * 避免把模型的思考过程误读成需要注意的问题。
 */
export default function ReasoningBlock({ content }: { content: string }) {
  const [open, setOpen] = useState(false);

  if (!content || content.trim().length === 0) return null;

  return (
    <div className={`v-reasoning ${open ? 'is-open' : ''}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="v-reasoning-toggle"
      >
        <Sparkles size={12} aria-hidden="true" />
        <span className="v-reasoning-title">思考过程</span>
        <span className="v-reasoning-count">{content.length} 字</span>
        {open ? (
          <ChevronDown size={12} className="v-reasoning-chev" aria-hidden="true" />
        ) : (
          <ChevronRight size={12} className="v-reasoning-chev" aria-hidden="true" />
        )}
      </button>
      {open && (
        <div className="v-reasoning-content">{content}</div>
      )}
    </div>
  );
}
