/**
 * 构建完成通知的 Windows toast XML（D-166）。
 *
 * Electron 的 `Notification` 在 Windows 通知中心里点击不触发 `click` 事件
 * （electron#49002，维护者确认自 Electron 15 起如此）；未打包应用可靠的唤回
 * 方式是协议激活——`launch` 指向自有协议，点击由 shell 转成第二次启动，经
 * 单实例锁转发回运行中的壳。协议由 main 在启动时 `setAsDefaultProtocolClient`
 * 注册，安装版与便携版通用。
 */

import { DEFAULT_DESKTOP_LOCALE, getDesktopMessages, type DesktopLocale } from './i18n.js';

export const BUILD_DONE_PROTOCOL = 'light-studio';
export const BUILD_DONE_LAUNCH_URL = `${BUILD_DONE_PROTOCOL}://build-done`;

/** toast XML 文本节点转义（& < >）。属性值只来自本模块常量，无需属性转义。 */
function escapeXmlText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export interface ToastOptions {
  readonly useProtocolActivation?: boolean;
}

export function buildToastXml(title: string, body: string, options: ToastOptions = {}): string {
  const useProtocol = options.useProtocolActivation !== false;
  const openTag = useProtocol
    ? `<toast launch="${BUILD_DONE_LAUNCH_URL}" activationType="protocol">`
    : '<toast>';
  return (
    openTag +
    '<visual><binding template="ToastGeneric">' +
    `<text>${escapeXmlText(title)}</text>` +
    `<text>${escapeXmlText(body)}</text>` +
    '</binding></visual></toast>'
  );
}

export function buildBuildDoneToast(
  locale: DesktopLocale = DEFAULT_DESKTOP_LOCALE,
  options: ToastOptions = {},
): {
  readonly title: string;
  readonly body: string;
  readonly xml: string;
} {
  const { buildDoneTitle: title, buildDoneBody: body } = getDesktopMessages(locale).notifications;
  return {
    title,
    body,
    xml: buildToastXml(title, body, options),
  };
}
