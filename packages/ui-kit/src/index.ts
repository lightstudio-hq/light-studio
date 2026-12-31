/**
 * @psb/ui-kit 的公开面（`docs/architecture/packages.md` §5.11）。
 *
 * - 组件实现在 `components/`，签名与契约桩一致；行为基元封装 `@base-ui/react`
 *   （全仓唯一允许 import 它的地方），外观只用 `@psb/ui-tokens` 与工作台主题 CSS 变量。
 * - 样式按职责拆分后由本包入口按固定顺序引入：
 *   公开站令牌 → 暗房工作台主题 → 令牌桥/滚动条 → 布局 → 基础控件 → 浮层。
 * - `test-ssr.ts` 是 SSR 单测助手，刻意不进本 barrel，不属于公开面。
 */
import '@psb/ui-tokens/tokens.css';
import './workbench-theme.css';
import './styles/tokens-bridge.css';
import './styles/layout.css';
import './styles/base-controls.css';
import './styles/fluid-motion.css';
import './styles/overlay.css';

export * from './components/index.js';
export type { DateFormatInput, FormatDateTimeOptions } from './utils/format.js';
export { formatBytes, formatDate, formatDateTime, formatDimensions } from './utils/format.js';
