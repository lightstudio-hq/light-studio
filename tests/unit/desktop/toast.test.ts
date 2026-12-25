/**
 * 构建完成 toast XML 的单测（D-166）：协议激活属性必须存在，文本要转义。
 */
import { describe, expect, it } from 'vitest';

import { BUILD_DONE_LAUNCH_URL, buildToastXml } from '../../../apps/desktop/src/toast.js';

describe('buildToastXml', () => {
  it('launch 指向 light-studio 协议且 activationType=protocol', () => {
    expect(BUILD_DONE_LAUNCH_URL).toBe('light-studio://build-done');
    const xml = buildToastXml('构建完成', '预览已更新，点击回到 Studio。');
    expect(xml).toContain(`<toast launch="${BUILD_DONE_LAUNCH_URL}" activationType="protocol">`);
    expect(xml).toContain('<text>构建完成</text>');
    expect(xml).toContain('<text>预览已更新，点击回到 Studio。</text>');
  });

  it('转义文本里的 XML 特殊字符', () => {
    const xml = buildToastXml('a<b>&c', 'x');
    expect(xml).toContain('<text>a&lt;b&gt;&amp;c</text>');
  });

  it('useProtocolActivation=false 时省略协议激活属性（便携版安全回退）', () => {
    const xml = buildToastXml('构建完成', '已完成。', { useProtocolActivation: false });
    expect(xml.startsWith('<toast><visual>')).toBe(true);
    expect(xml).not.toContain('activationType="protocol"');
    expect(xml).not.toContain('launch=');
  });
});
