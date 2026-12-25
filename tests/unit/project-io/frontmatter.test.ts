/**
 * Markdown frontmatter（docs/specs/project-layout.md §4：「YAML frontmatter + 正文」）。
 *
 * 契约只要求「frontmatter + 正文」两段，解析器是 project-io 的职责（D-093）。这几条钉住
 * 三件事：YAML 标量（含日期、布尔）不被当成字符串、正文不被吃进 frontmatter、坏输入
 * 返回 `null` 而不是抛异常（诊断要能指到文件）。
 */

import { describe, expect, it } from 'vitest';

import {
  readFrontMatter,
  readFrontMatterBody,
  writeFrontMatter,
} from '../../../packages/project-io/src/index.js';

describe('readFrontMatter', () => {
  it('按 YAML 解析，保留数字与布尔类型', () => {
    const text = '---\nid: 01JD8Q2W3X4Y5Z6A7B8C9D0E2G\norder: 0\nwithdrawn: false\n---\n\n正文\n';
    expect(readFrontMatter(text)).toEqual({
      id: '01JD8Q2W3X4Y5Z6A7B8C9D0E2G',
      order: 0,
      withdrawn: false,
    });
  });

  it('嵌套映射与数组按 YAML 形状还原', () => {
    const text = '---\nintro:\n  zh-CN: 你好\nmodules:\n  - type: catalog\n---\n';
    expect(readFrontMatter(text)).toEqual({
      intro: { 'zh-CN': '你好' },
      modules: [{ type: 'catalog' }],
    });
  });

  it('没有 frontmatter、不是映射、语法错，一律返回 null', () => {
    expect(readFrontMatter('# 只有正文\n')).toBeNull();
    expect(readFrontMatter('---\n- a\n- b\n---\n')).toBeNull();
    expect(readFrontMatter('---\na: [1, 2\n---\n')).toBeNull();
  });

  it('空 frontmatter 返回空对象（缺字段由 schema 报）', () => {
    expect(readFrontMatter('---\n---\n')).toEqual({});
  });

  it('CRLF 也认', () => {
    expect(readFrontMatter('---\r\na: 1\r\n---\r\n\r\n正文\r\n')).toEqual({ a: 1 });
  });
});

describe('readFrontMatterBody', () => {
  it('只回 frontmatter 之后的正文', () => {
    const text = '---\na: 1\n---\n\n第一段\n';
    expect(readFrontMatterBody(text)).toBe('第一段\n');
  });

  it('没有 frontmatter 时原样返回', () => {
    expect(readFrontMatterBody('正文\n')).toBe('正文\n');
  });
});

describe('writeFrontMatter', () => {
  it('写出的结果能被自己读回（round-trip）', () => {
    const data = { id: '01JD8Q2W3X4Y5Z6A7B8C9D0E2G', order: 0, intro: { 'zh-CN': '你好' } };
    const text = writeFrontMatter(data, '正文\n');
    expect(text.startsWith('---\n')).toBe(true);
    expect(text.endsWith('---\n\n正文\n')).toBe(true);
    expect(readFrontMatter(text)).toEqual(data);
    expect(readFrontMatterBody(text)).toBe('正文\n');
  });

  it('正文前多余空行只留一个分隔空行', () => {
    expect(writeFrontMatter({ a: 1 }, '\n\n正文')).toBe('---\na: 1\n---\n\n正文');
  });

  it('闭合分隔线必须独立成行，不把 ---foo 误判为结束', () => {
    const text = '---\ntitle: 测试\n---foo\n---\n\n正文\n';
    expect(readFrontMatter(text)).toBeNull();
    expect(readFrontMatter('---\na: 1\n---')).toEqual({ a: 1 });
  });
});
