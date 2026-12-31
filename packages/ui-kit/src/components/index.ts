/**
 * @psb/ui-kit 组件桶（`docs/architecture/packages.md` §5.11）。
 *
 * 每个组件一个模块；本文件只做显式点名转发（packages.md §4 I1），
 * 公开面符号与契约桩完全一致，C 树按桩写的代码不受影响。
 */

// 展示型诊断（本包自有形状，P-Q07）
export type { DiagnosisView } from './diagnosis-view.js';

// 外壳与布局
export type { AppShellProps } from './app-shell.js';
export { AppShell } from './app-shell.js';
export type { DrawerProps } from './drawer.js';
export { Drawer } from './drawer.js';
export type { NavIconName, NavIconProps } from './nav-icon.js';
export { NavIcon } from './nav-icon.js';
export type { BrandMarkProps } from './brand-mark.js';
export { BrandMark } from './brand-mark.js';
export type { StudioIconProps, StudioIconWeight } from './icons.js';
export {
  AlertCircleIcon,
  AlertTriangleIcon,
  ApertureIcon,
  ArchiveIcon,
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  ArrowUpRightIcon,
  BadgeCheckIcon,
  BlocksIcon,
  BookmarkIcon,
  BookOpenIcon,
  CameraIcon,
  CheckCircleIcon,
  CheckIcon,
  CheckSquareIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  CircleIcon,
  ClipboardCheckIcon,
  ClipboardIcon,
  ClockIcon,
  CloseIcon,
  CloudDownloadIcon,
  CloudSyncIcon,
  CodeIcon,
  CollectionIcon,
  ColumnsIcon,
  CompassIcon,
  CopyIcon,
  CropIcon,
  DatabaseIcon,
  DEFAULT_ICON_STROKE_WIDTH,
  DEFAULT_ICON_WEIGHT,
  DesktopIcon,
  DownloadIcon,
  EditIcon,
  EditViewIcon,
  ExternalLinkIcon,
  EyeIcon,
  EyeOffIcon,
  FileCodeIcon,
  FileTextIcon,
  FilterIcon,
  FitViewIcon,
  FlagIcon,
  FlaskIcon,
  FlowBoardIcon,
  FocusTargetIcon,
  FolderIcon,
  FolderOpenIcon,
  GaugeIcon,
  GitBranchIcon,
  GlobeIcon,
  GridIcon,
  GripIcon,
  HardDriveIcon,
  HeartIcon,
  HelpCircleIcon,
  HistoryIcon,
  HistoryRestoreIcon,
  HomeIcon,
  ImportIcon,
  InboxIcon,
  InfoIcon,
  KeyIcon,
  LanguagesIcon,
  LayersIcon,
  LayoutTemplateIcon,
  LinkIcon,
  ListIcon,
  LockIcon,
  LogOutIcon,
  MaximizeIcon,
  MinusIcon,
  MobileIcon,
  MoonIcon,
  MoreHorizontalIcon,
  MoreVerticalIcon,
  NavAddIcon,
  NavRemoveIcon,
  normalizeEvenIconSize,
  PackageIcon,
  PaletteIcon,
  PanelBottomIcon,
  PanelLeftIcon,
  PanelRightIcon,
  PanelTopIcon,
  PhotoIcon,
  PhotosIcon,
  PlayIcon,
  PlugIcon,
  PlusIcon,
  PublishIcon,
  PulseIcon,
  RedoIcon,
  RefreshIcon,
  ResetIcon,
  RotateCcwIcon,
  RotateCwIcon,
  SaveIcon,
  SearchCheckIcon,
  SearchIcon,
  SeriesIcon,
  ServerIcon,
  SettingsIcon,
  ShieldCheckIcon,
  SlidersIcon,
  SparklesIcon,
  SplitDiffIcon,
  StarIcon,
  SunIcon,
  SwapIcon,
  SwatchesIcon,
  TabletIcon,
  TerminalIcon,
  TrashIcon,
  TypeIcon,
  UndoIcon,
  UnlinkIcon,
  UnlockIcon,
  UploadIcon,
  UserIcon,
  WandIcon,
  WatermarkIcon,
  WorksIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from './icons.js';
export type { CustomPhotoIconProps } from './custom-photo-icons.js';
export {
  AspectRatioFrameIcon,
  DarkroomCompareIcon,
  EditorialStreamIcon,
  ExifBadgeIcon,
  ImportPhotoIcon,
  JustifiedLayoutIcon,
  MasonryLayoutIcon,
  WatermarkFrameIcon,
} from './custom-photo-icons.js';
export type {
  ScrollEdgeAxis,
  ScrollEdgeFadeBindings,
  ScrollEdgeFadeState,
  ScrollEdgeMetrics,
  UseScrollEdgeFadeOptions,
} from './scroll-edge-fade.js';
export {
  clearScrollEdgeFade,
  computeScrollEdgeFade,
  syncScrollEdgeFade,
  useScrollEdgeFade,
} from './scroll-edge-fade.js';
export type { SplitPaneProps } from './split-pane.js';
export { SplitPane } from './split-pane.js';
export type { ToolbarProps } from './toolbar.js';
export { Toolbar } from './toolbar.js';
export type { ThemeName, ThemeProviderProps } from './theme-provider.js';
export {
  THEME_STORAGE_KEY,
  ThemeProvider,
  normalizeThemeName,
  readStoredTheme,
  syncPortalThemes,
  writeStoredTheme,
} from './theme-provider.js';

// 页面骨架
export type { PageHeaderBreadcrumb, PageHeaderProps } from './page-header.js';
export { PageHeader } from './page-header.js';
export type { SurfaceCardProps } from './surface-card.js';
export { SurfaceCard } from './surface-card.js';
export type { SaveDockProps, SaveDockState, SaveShortcutEvent } from './save-dock.js';
export { isSaveShortcut, SaveDock } from './save-dock.js';
export type { SkeletonProps, SkeletonVariant } from './skeleton.js';
export { Skeleton } from './skeleton.js';
export type { StepItem, StepsProps } from './steps.js';
export { Steps } from './steps.js';

// 数据展示
export type { MetricCardProps } from './metric-card.js';
export { MetricCard } from './metric-card.js';

// 状态与提示
export type { BadgeProps, BadgeTone } from './badge.js';
export { Badge } from './badge.js';
export type { InlineAlertProps, InlineAlertTone } from './inline-alert.js';
export { InlineAlert } from './inline-alert.js';
export type { StatusState, StatusBadgeProps } from './status-badge.js';
export { StatusBadge } from './status-badge.js';
export type { ReadOnlyBannerProps } from './read-only-banner.js';
export { ReadOnlyBanner } from './read-only-banner.js';
export type { EmptyStateProps } from './empty-state.js';
export { EmptyState } from './empty-state.js';
export type { ToastProps, ToastTone } from './toast.js';
export { Toast } from './toast.js';

// 诊断与检查
export type { DiagnosisListProps } from './diagnosis-list.js';
export { DiagnosisList } from './diagnosis-list.js';

// 预览与导入
export type { AssetCardKind, AssetCardProps } from './asset-card.js';
export { AssetCard } from './asset-card.js';
export type { LightboxItem, LightboxProps } from './lightbox.js';
export { lightboxIndex, Lightbox } from './lightbox.js';
export type { DeviceKind, DeviceFrameProps } from './device-frame.js';
export { DeviceFrame } from './device-frame.js';
export type { PreviewFrameProps } from './preview-frame.js';
export { PreviewFrame } from './preview-frame.js';
export type { SegmentedControlOption, SegmentedControlProps } from './segmented-control.js';
export { SegmentedControl } from './segmented-control.js';
export type {
  FluidAxis,
  FluidOrientation,
  FluidRect,
  FluidRenderFrame,
  FluidSimulationConfig,
  FluidSimulationState,
  FluidTabMode,
  InkDropPathOptions,
  InkDropSimulationState,
  SpringConfig,
  SpringState,
  StretchyRectGeometry,
  StretchyRectOptions,
  StretchySimulationState,
} from './fluid-motion-math.js';
export {
  CROSS_AXIS_SPRING,
  DEFAULT_FLUID_RADIUS,
  INK_DROP_COVER_THRESHOLD,
  INK_LEAD_SPRING,
  INK_TRAIL_SPRING,
  SPRING_MAX_DT,
  SPRING_POS_EPSILON,
  SPRING_SUBSTEP_DT,
  SPRING_VEL_EPSILON,
  STRETCHY_LEAD_SPRING,
  STRETCHY_LONG_JUMP_PX,
  STRETCHY_MAX_STRETCH_RATIO,
  STRETCHY_TRAIL_SPRING,
  buildCapsulePath,
  buildInkDropPath,
  buildStretchyRect,
  computeIndicatorCoverage,
  createFluidSimulation,
  getFluidSimulationFrame,
  isFluidSimulationSettled,
  isSpringSettled,
  resolveOrientation,
  retargetFluidSimulation,
  snapFluidSimulation,
  stepFluidSimulation,
  stepSpring,
} from './fluid-motion-math.js';
export type {
  FluidTabIndicatorProps,
  FluidTabRailBindings,
  UseFluidTabIndicatorOptions,
  UseTablistKeyboardOptions,
} from './fluid-tab-indicator.js';
export {
  DEFAULT_FLUID_ACTIVE_SELECTOR,
  FluidTabIndicator,
  resolveTablistKeyTarget,
  useFluidTabIndicator,
  useTablistKeyboard,
} from './fluid-tab-indicator.js';
export type { AddressInputProps } from './address-input.js';
export { AddressInput } from './address-input.js';
export type { ImportQueueRowProps } from './import-queue-row.js';
export { ImportQueueRow } from './import-queue-row.js';

// 表单与数据
export type { CheckboxProps } from './checkbox.js';
export { Checkbox } from './checkbox.js';
export type { FieldGroupProps } from './field-group.js';
export { FieldGroup } from './field-group.js';
export type { SelectOption, SelectOptionGroup, SelectProps } from './select.js';
export { Select } from './select.js';
export type { SwitchProps } from './switch.js';
export { Switch } from './switch.js';
export type { TabItem, TabsProps } from './tabs.js';
export { Tabs } from './tabs.js';
export type { WorkbenchTableColumn, WorkbenchTableProps } from './workbench-table.js';
export { WorkbenchTable } from './workbench-table.js';

// 对话框与浮层
export type { ConfirmDialogProps } from './confirm-dialog.js';
export { ConfirmDialog } from './confirm-dialog.js';
export type { DialogProps, DialogSize } from './dialog.js';
export { Dialog } from './dialog.js';
export type { SideDialogProps } from './side-dialog.js';
export { SideDialog } from './side-dialog.js';
export type { EscapeHandler, EscapeLayerPriority } from './escape-stack.js';
export {
  ESCAPE_LAYER_PRIORITY,
  dispatchTopEscape,
  forwardIframeEscape,
  hasActiveEscapeLayers,
  registerEscapeLayer,
  useEscapeLayer,
} from './escape-stack.js';
export type { TooltipProps, TooltipProviderProps } from './tooltip.js';
export {
  DEFAULT_TOOLTIP_CLOSE_DELAY,
  DEFAULT_TOOLTIP_DELAY,
  DEFAULT_TOOLTIP_TIMEOUT,
  Tooltip,
  TooltipProvider,
} from './tooltip.js';
// 行为基元转发（D-007：行为基元来自 Base UI；本包持有 @base-ui/react 依赖）：
// Menu 不再包第二层——行菜单或顶栏下拉这类轻量弹层由页面直接组装
// Root / Trigger / Positioner / Popup，外观类名由页面/overlay.css 自带。
export { Menu } from '@base-ui/react/menu';
