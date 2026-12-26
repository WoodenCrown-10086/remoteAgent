import { describe, expect, it } from 'vitest';
import { buildQqTaskMessage, extractUrls } from '@/lib/qq-notify';

describe('extractUrls', () => {
  it('提取 http(s) URL、去重、去掉尾部标点', () => {
    const text =
      '见 https://a.example/x, 以及 (https://b.example/y). 重复 https://a.example/x 再来 https://b.example/y';
    expect(extractUrls(text)).toEqual(['https://a.example/x', 'https://b.example/y']);
  });

  it('没有 URL 返回空数组', () => {
    expect(extractUrls('no link here')).toEqual([]);
  });
});

describe('buildQqTaskMessage', () => {
  it('error 状态 → 失败通知', () => {
    expect(buildQqTaskMessage('error', '很长很长的错误详情')).toBe(
      '⚠️ [Agent 任务失败] 执行出错，请到 Web 端查看详情。',
    );
  });

  it('done + 空摘要 → 只有完成标题', () => {
    expect(buildQqTaskMessage('done', '')).toBe('✅ [Agent 任务完成]');
    expect(buildQqTaskMessage('done')).toBe('✅ [Agent 任务完成]');
  });

  it('保留 e2b 验证地址（排最前，最多 3 个）', () => {
    const raw =
      '已完成。详见 https://docs.example.com/a 以及 https://3000-abc.e2b.app 和 https://other.example.com/b https://fourth.example.com/d https://fifth.example.com/e';
    const msg = buildQqTaskMessage('done', raw);
    expect(msg).toContain('✅ [Agent 任务完成]');
    expect(msg).toContain('🔗 验证地址：');
    const urls = msg.split('🔗 验证地址：\n')[1].split('\n');
    expect(urls[0]).toBe('https://3000-abc.e2b.app'); // e2b 优先
    expect(urls.length).toBe(3); // 最多 3 个
    expect(msg).not.toContain('https://fifth.example.com/e');
  });

  it('去掉 markdown 标记 / 代码块 / 表格行，摘要被截到 220 字以内', () => {
    const raw = [
      '## 标题',
      '**加粗** 成功了',
      '```js',
      'console.log("secret code block")',
      '```',
      '| a | b |',
      '| --- | --- |',
      'https://3000-xyz.e2b.app',
      'x'.repeat(400),
    ].join('\n');
    const msg = buildQqTaskMessage('done', raw);
    expect(msg).not.toContain('console.log');
    expect(msg).not.toContain('##');
    expect(msg).toContain('🔗 验证地址：\nhttps://3000-xyz.e2b.app');
    const summaryLine = msg.split('\n').find((l) => l.startsWith('📌 '))!;
    // 去掉 '📌 ' 前缀（3 个 UTF-16 单元）后：最多 220 字 + 省略号
    expect(summaryLine.slice('📌 '.length).length).toBeLessThanOrEqual(221);
    expect(summaryLine.endsWith('…')).toBe(true);
  });

  it('足够短时不会加省略号', () => {
    const msg = buildQqTaskMessage('done', '任务完成，做了 A 和 B。');
    expect(msg).toContain('📌 任务完成，做了 A 和 B。');
    expect(msg).not.toContain('…');
  });
});
