'use client';

import { memo } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

/**
 * Markdown 渲染块 · PRISM VEIL
 * 注意：所有块级元素继续用 padding 而非 margin —— Virtuoso 的 ResizeObserver 测高
 * 不把 margin 计入 contentRect，用 margin 会导致虚拟列表高度估算错位与滚动白屏。
 * 仅替换视觉类名与设计令牌，不改变解析与 memo 行为。
 */
function MarkdownBlock({ content }: { content: string }) {
  return (
    <div className="markdown-body">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          p: ({ children }) => <p className="v-md-p">{children}</p>,
          h1: ({ children }) => <h1 className="v-md-h1">{children}</h1>,
          h2: ({ children }) => <h2 className="v-md-h2">{children}</h2>,
          h3: ({ children }) => <h3 className="v-md-h3">{children}</h3>,
          ul: ({ children }) => <ul className="v-md-list is-unordered">{children}</ul>,
          ol: ({ children }) => <ol className="v-md-list is-ordered">{children}</ol>,
          li: ({ children }) => <li>{children}</li>,
          code: ({ children, className }) => {
            const isInline = !className;
            if (isInline) {
              return <code className="v-md-inline-code">{children}</code>;
            }
            return (
              <pre className="v-md-pre">
                <code className={className}>{children}</code>
              </pre>
            );
          },
          pre: ({ children }) => <>{children}</>,
          blockquote: ({ children }) => (
            <blockquote className="v-md-quote">{children}</blockquote>
          ),
          a: ({ children, href }) => (
            <a href={href} target="_blank" rel="noreferrer" className="v-md-link">
              {children}
            </a>
          ),
          table: ({ children }) => (
            <div className="v-md-table-wrap">
              <table className="v-md-table">{children}</table>
            </div>
          ),
          th: ({ children }) => <th>{children}</th>,
          td: ({ children }) => <td>{children}</td>,
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

export default memo(MarkdownBlock);
