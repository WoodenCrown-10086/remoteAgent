/**
 * QQ 机器人「任务完成」通知的精简摘要。
 *
 * 最终总结（主 Agent 的最后一轮文本）通常很长（markdown 报告 / 表格 / 代码块），
 * QQ 单条消息上限约 1800 字符。这里只保留关键字段：
 *   - 状态（完成 / 失败）
 *   - 一句话摘要（去 markdown，截断 ~220 字）
 *   - 验证地址（提取到的 URL，优先 E2B 公网地址）
 */

const MAX_TEXT = 220;

/** 从文本里提取所有 http(s) URL（去重、去掉尾部标点） */
export function extractUrls(text: string): string[] {
  const urls: string[] = [];
  for (const m of text.matchAll(/https?:\/\/[^\s)\]}>"'`]+/g)) {
    const u = m[0].replace(/[.,;:!?]+$/, '');
    if (!urls.includes(u)) urls.push(u);
  }
  return urls;
}

/** 把最终总结压缩成 QQ 通知（约 1.8k 字符以内） */
export function buildQqTaskMessage(status: 'done' | 'error', rawSummary?: string): string {
  if (status === 'error') {
    return '⚠️ [Agent 任务失败] 执行出错，请到 Web 端查看详情。';
  }

  const raw = (rawSummary || '').trim();
  if (!raw) return '✅ [Agent 任务完成]';

  const urls = extractUrls(raw);
  // E2B 公网地址优先展示（最可能是「验证地址」）
  const ordered = [...urls].sort(
    (a, b) => Number(b.includes('.e2b.app')) - Number(a.includes('.e2b.app')),
  );

  // 去掉代码块、markdown 表格/标记，压成一段纯文本
  let text = raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^\s*\|.*\|\s*$/gm, ' ')
    .replace(/[#>*`_~|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  for (const u of urls) text = text.split(u).join(' ');
  text = text.replace(/\s+/g, ' ').trim();

  if (text.length > MAX_TEXT) text = `${text.slice(0, MAX_TEXT).trimEnd()}…`;

  const lines = ['✅ [Agent 任务完成]'];
  if (text) lines.push(`📌 ${text}`);
  if (ordered.length > 0) lines.push(`🔗 验证地址：\n${ordered.slice(0, 3).join('\n')}`);
  return lines.join('\n');
}
