import { describe, expect, it } from 'vitest';
import {
  SKILL_NAME_RE,
  slugError,
  toStringArray,
} from '@/agent/platform/admin-validation';

describe('toStringArray', () => {
  it('数组：trim + 去空', () => {
    expect(toStringArray([' a ', 'b', '', '  '])).toEqual(['a', 'b']);
  });
  it('字符串：按换行 / 逗号（中英文）拆分', () => {
    expect(toStringArray('a\n b, c，d')).toEqual(['a', 'b', 'c', 'd']);
  });
  it('undefined / null / number → []', () => {
    expect(toStringArray(undefined)).toEqual([]);
    expect(toStringArray(null)).toEqual([]);
    expect(toStringArray(123)).toEqual([]);
  });
});

describe('slugError', () => {
  it('合法 slug', () => {
    expect(slugError('report-designer')).toBeNull();
    expect(slugError('coding-agent')).toBeNull();
    expect(slugError('a1')).toBeNull();
  });
  it('非法：太短 / 大写 / 下划线 / 空格 / 中文', () => {
    expect(slugError('a')).not.toBeNull();
    expect(slugError('Report')).not.toBeNull();
    expect(slugError('a_b')).not.toBeNull();
    expect(slugError('a b')).not.toBeNull();
    expect(slugError('报表')).not.toBeNull();
  });
});

describe('SKILL_NAME_RE', () => {
  it('允许字母数字 - _', () => {
    expect(SKILL_NAME_RE.test('beautiful-report')).toBe(true);
    expect(SKILL_NAME_RE.test('my_skill2')).toBe(true);
  });
  it('不允许空格 / 中文', () => {
    expect(SKILL_NAME_RE.test('bad name')).toBe(false);
    expect(SKILL_NAME_RE.test('中文')).toBe(false);
  });
});
