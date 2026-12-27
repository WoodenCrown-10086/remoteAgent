'use client';

import { memo } from 'react';
import { ArrowUpRight, Loader2, Trash2 } from 'lucide-react';

interface Props {
  value: string;
  loading: boolean;
  summary: string;
  onChange: (v: string) => void;
  onSend: (killAfter: boolean) => void;
  onStop: () => void;
}

/**
 * 底部输入台 · PRISM VEIL 暮色折光
 * props / 键盘与发送、销毁、中止行为保持不变；仅替换视觉与可访问标签。
 */
function ChatInput({ value, loading, summary, onChange, onSend, onStop }: Props) {
  return (
    <div className="v-composer-wrap">
      <div className="v-composer">
        <div className="v-composer-top">
          <textarea
            rows={2}
            maxLength={24000}
            placeholder="描述你的任务，目标越具体，Agent 走得越稳…"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                if (!loading) onSend(false);
              }
            }}
            className="v-composer-input"
            aria-label="任务描述"
          />
        </div>
        <div className="v-composer-bottom">
          <div className="v-composer-tools">
            <span className="v-composer-hint" aria-hidden="true">
              <kbd>Enter</kbd> 发送 · <kbd>Shift</kbd> + <kbd>Enter</kbd> 换行
            </span>
            <span className="v-composer-summary" title={summary}>{summary}</span>
          </div>
          <div className="v-composer-actions">
            <button
              type="button"
              className="v-btn v-btn-quiet v-btn-sm"
              onClick={() => onSend(true)}
              disabled={loading || !value.trim()}
              title="发送任务，结束后销毁本次沙箱"
            >
              <Trash2 size={12} />
              发送后销毁
            </button>
            <button
              type="button"
              className="v-btn v-btn-primary v-btn-sm v-send-btn"
              onClick={() => onSend(false)}
              disabled={loading || !value.trim()}
            >
              {loading ? (
                <>
                  <Loader2 size={13} className="animate-spin" />
                  执行中…
                </>
              ) : (
                <>
                  发送
                  <ArrowUpRight size={14} />
                </>
              )}
            </button>
            {loading && (
              <button
                type="button"
                className="v-stop-btn"
                onClick={onStop}
                title="中止当前任务；已完成的内容会保留"
              >
                <span className="v-stop-glyph" aria-hidden="true" />
                中止
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default memo(ChatInput);
