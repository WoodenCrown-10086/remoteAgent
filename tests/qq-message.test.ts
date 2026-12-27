import { describe, expect, it } from 'vitest';
import { normalizeC2CMessage, summarizeUnsupportedParts } from '@/lib/qq-message';

const baseAuthor = { user_openid: 'OPENID_1', username: '小胡' };

describe('normalizeC2CMessage —— 文本', () => {
  it('普通文本消息 (message_type=0)', () => {
    const m = normalizeC2CMessage({
      id: 'm1',
      content: '你好，帮我做一份数据表',
      message_type: 0,
      author: baseAuthor,
      timestamp: '2026-12-27T10:00:00+08:00',
    });
    expect(m.msgId).toBe('m1');
    expect(m.openid).toBe('OPENID_1');
    expect(m.username).toBe('小胡');
    expect(m.messageType).toBe(0);
    expect(m.text).toBe('你好，帮我做一份数据表');
    expect(m.parts).toEqual([{ type: 'text', text: '你好，帮我做一份数据表' }]);
    expect(m.hasNonText).toBe(false);
  });

  it('内联表情标签 <faceType=...> → face part（保留原始标记）', () => {
    const m = normalizeC2CMessage({
      id: 'm2',
      content: '你好<faceType=1,faceId="1",ext="abc"/>呀',
      message_type: 0,
      author: baseAuthor,
    });
    expect(m.parts.filter((p) => p.type === 'text').length).toBe(2);
    const face = m.parts.find((p) => p.type === 'face') as any;
    expect(face.raw).toContain('faceType=1');
    expect(m.text).toContain('你好');
    expect(m.text).toContain('呀');
    expect(m.hasNonText).toBe(true);
    expect(summarizeUnsupportedParts(m.parts)).toContain('表情');
  });

  it('空白 / 只有空格 → text 为空', () => {
    const m = normalizeC2CMessage({ id: 'm3', content: '   ', message_type: 0, author: baseAuthor });
    expect(m.text).toBe('');
  });
});

describe('normalizeC2CMessage —— 附件类型（保留兼容）', () => {
  it('图片附件 → image part（url/宽高/大小）', () => {
    const m = normalizeC2CMessage({
      id: 'img1',
      content: '',
      message_type: 0,
      author: baseAuthor,
      attachments: [
        { url: 'https://example.com/a.jpg', content_type: 'image/jpeg', filename: 'a.jpg', width: 100, height: 200, size: 1234 },
      ],
    });
    expect(m.text).toBe('');
    expect(m.hasNonText).toBe(true);
    expect(m.parts).toEqual([
      {
        type: 'image',
        url: 'https://example.com/a.jpg',
        contentType: 'image/jpeg',
        filename: 'a.jpg',
        width: 100,
        height: 200,
        size: 1234,
      },
    ]);
    expect(summarizeUnsupportedParts(m.parts)).toBe('图片');
  });

  it('语音附件 → voice part（wavUrl / asrText 也保留）', () => {
    const m = normalizeC2CMessage({
      id: 'v1',
      content: '',
      message_type: 0,
      author: baseAuthor,
      attachments: [
        { content_type: 'voice', url: 'https://example.com/a.amr', voice_wav_url: 'https://example.com/a.wav', asr_refer_text: '今天天气', size: 99 },
      ],
    });
    const v: any = m.parts.find((p) => p.type === 'voice');
    expect(v.url).toBe('https://example.com/a.amr');
    expect(v.wavUrl).toBe('https://example.com/a.wav');
    expect(v.asrText).toBe('今天天气');
    expect(m.text).toBe(''); // 目前语音不进入 text（未来可以用 asrText）
  });

  it('视频 / 其他文件', () => {
    const m = normalizeC2CMessage({
      id: 'vid1',
      content: '',
      author: baseAuthor,
      attachments: [
        { content_type: 'video/mp4', url: 'https://example.com/v.mp4', filename: 'v.mp4', size: 1000 },
        { content_type: 'file', url: 'https://example.com/f.pdf', filename: 'f.pdf', size: 2000 },
      ],
    });
    expect(m.parts.map((p) => p.type)).toEqual(['video', 'file']);
    const file: any = m.parts[1];
    expect(file.filename).toBe('f.pdf');
    expect(summarizeUnsupportedParts(m.parts)).toBe('视频、文件');
  });

  it('文字 + 图片混合：text 保留，hasNonText=true（附件 part 也在）', () => {
    const m = normalizeC2CMessage({
      id: 'mix1',
      content: '看这个图',
      author: baseAuthor,
      attachments: [{ content_type: 'image/png', url: 'https://example.com/p.png' }],
    });
    expect(m.text).toBe('看这个图');
    expect(m.hasNonText).toBe(true);
    expect(m.parts.map((p) => p.type)).toEqual(['text', 'image']);
  });
});

describe('normalizeC2CMessage —— 其他消息类型', () => {
  it('ARK 卡片 (message_type=3)', () => {
    const m = normalizeC2CMessage({
      id: 'ark1',
      content: '[卡片消息] 小程序',
      message_type: 3,
      author: baseAuthor,
      ark_data: { ark_type: 'miniapp', ark_name: '小程序', prompt: '打卡', fields: { title: '快来完成今日学习打卡' } },
    });
    const ark: any = m.parts.find((p) => p.type === 'ark');
    expect(ark.arkType).toBe('miniapp');
    expect(ark.arkName).toBe('小程序');
    expect(ark.prompt).toBe('打卡');
    expect(m.text).toBe(''); // 卡片内容不当作文字指令
    expect(m.hasNonText).toBe(true);
    expect(summarizeUnsupportedParts(m.parts)).toBe('卡片消息');
  });

  it('戳一戳 (message_type=104)', () => {
    const m = normalizeC2CMessage({
      id: 'nudge1',
      content: '小胡戳了戳你',
      message_type: 104,
      author: baseAuthor,
      nudge: { action: '戳一戳' },
    });
    expect(m.parts).toEqual([{ type: 'nudge', action: '戳一戳' }]);
    expect(m.text).toBe('');
  });

  it('引用消息 (message_type=103)：主文字保留 + quote part', () => {
    const m = normalizeC2CMessage({
      id: 'q1',
      content: '这个建议很有帮助，谢谢你！',
      message_type: 103,
      author: baseAuthor,
      msg_elements: [{ msg_idx: 'REFIDX_aaa', message_type: 103, content: '每天坚持阅读半小时' }],
    });
    expect(m.text).toBe('这个建议很有帮助，谢谢你！');
    expect(m.hasNonText).toBe(true);
    const quote: any = m.parts.find((p) => p.type === 'quote');
    expect(quote.content).toBe('每天坚持阅读半小时');
    expect(summarizeUnsupportedParts(m.parts)).toBe('引用消息');
  });

  it('未知 message_type (101) → unknown part，不当作文字', () => {
    const m = normalizeC2CMessage({
      id: 'u1',
      content: 'some content',
      message_type: 101,
      author: baseAuthor,
    });
    expect(m.parts.some((p) => p.type === 'unknown')).toBe(true);
    expect(m.text).toBe('');
  });

  it('缺 author 时不抛错、openid undefined', () => {
    const m = normalizeC2CMessage({ id: 'x1', content: 'hi' });
    expect(m.openid).toBeUndefined();
    expect(m.text).toBe('hi');
  });
});

describe('message_scene.ext → msg_idx / ref_msg_idx', () => {
  it('解析引用的消息索引（ref_msg_idx）与本条索引（msg_idx）', () => {
    const m = normalizeC2CMessage({
      id: 'q1',
      content: '好的',
      message_type: 103,
      author: baseAuthor,
      message_scene: { source: 'default', ext: ['ref_msg_idx=REF_A', 'msg_idx=REF_B'] },
      msg_elements: [{ msg_idx: 'REF_A', message_type: 103, content: '之前的话' }],
    });
    expect(m.refMsgIdx).toBe('REF_A');
    expect(m.msgIdx).toBe('REF_B');
  });
  it('没有 message_scene.ext → undefined', () => {
    const m = normalizeC2CMessage({ id: 'q2', content: 'hi', author: baseAuthor });
    expect(m.refMsgIdx).toBeUndefined();
    expect(m.msgIdx).toBeUndefined();
  });
  it('值里带 = 也能解析（base64 索引）', () => {
    const m = normalizeC2CMessage({
      id: 'q3',
      content: 'x',
      author: baseAuthor,
      message_scene: { ext: ['ref_msg_idx=REFIDX_ab+cd==', 'msg_idx=REFIDX_new=='] },
    });
    expect(m.refMsgIdx).toBe('REFIDX_ab+cd==');
    expect(m.msgIdx).toBe('REFIDX_new==');
  });
});

describe('summarizeUnsupportedParts', () => {
  it('去重并保持顺序', () => {
    expect(
      summarizeUnsupportedParts([
        { type: 'text', text: 'a' },
        { type: 'image', url: 'x' },
        { type: 'image', url: 'y' },
        { type: 'voice', url: 'z' },
        { type: 'face', raw: '<faceType=1>' },
      ]),
    ).toBe('图片、语音、表情');
  });
});
