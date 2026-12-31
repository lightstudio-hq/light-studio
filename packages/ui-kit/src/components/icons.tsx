/* eslint-disable @typescript-eslint/no-unsafe-argument -- @phosphor-icons/react@2.1.10 dist/ssr/*.d.ts imports '../lib/types' without '.js' under nodenext; wrappers stay strictly typed via PhosphorIcon. */
/**
 * 统一语义图标层（ADR-0123 / D-325，取代 ADR-0120）。
 *
 * 全仓唯二允许直接 import `@phosphor-icons/react/dist/ssr/*` 的模块之一（与 `nav-icon.tsx`
 * 同属 `@psb/ui-kit`）。因 `apps/studio/vite.config.mjs` 保留 `treeshake: false` 以防
 * 丢失 CSS，本文件严禁从根入口 barrel 导入，必须逐图标走 `/dist/ssr/<Name>` 按需子路径。
 *
 * 视觉体系：
 * - 统一 `256×256` 视框，默认 `weight="regular"`（等效 `1.5px@24px`）；
 * - `filled={true}` 自动切换 `weight="fill"`；`size >= 28` 未显式指定时切换 `weight="light"`；
 * - 图标默认仅作视觉辅助（`aria-hidden="true"`、`focusable="false"`），颜色跟随 `currentColor`。
 */
import type { Icon as PhosphorIcon, IconWeight } from '@phosphor-icons/react/dist/lib/types';
import { ApertureIcon as PhAperture } from '@phosphor-icons/react/dist/ssr/Aperture';
import { ArchiveIcon as PhArchive } from '@phosphor-icons/react/dist/ssr/Archive';
import { ArrowClockwiseIcon as PhArrowClockwise } from '@phosphor-icons/react/dist/ssr/ArrowClockwise';
import { ArrowCounterClockwiseIcon as PhArrowCounterClockwise } from '@phosphor-icons/react/dist/ssr/ArrowCounterClockwise';
import { ArrowDownIcon as PhArrowDown } from '@phosphor-icons/react/dist/ssr/ArrowDown';
import { ArrowLeftIcon as PhArrowLeft } from '@phosphor-icons/react/dist/ssr/ArrowLeft';
import { ArrowLineDownIcon as PhArrowLineDown } from '@phosphor-icons/react/dist/ssr/ArrowLineDown';
import { ArrowLineUpIcon as PhArrowLineUp } from '@phosphor-icons/react/dist/ssr/ArrowLineUp';
import { ArrowRightIcon as PhArrowRight } from '@phosphor-icons/react/dist/ssr/ArrowRight';
import { ArrowsClockwiseIcon as PhArrowsClockwise } from '@phosphor-icons/react/dist/ssr/ArrowsClockwise';
import { ArrowsLeftRightIcon as PhArrowsLeftRight } from '@phosphor-icons/react/dist/ssr/ArrowsLeftRight';
import { ArrowsOutSimpleIcon as PhArrowsOutSimple } from '@phosphor-icons/react/dist/ssr/ArrowsOutSimple';
import { ArrowSquareOutIcon as PhArrowSquareOut } from '@phosphor-icons/react/dist/ssr/ArrowSquareOut';
import { ArrowUpIcon as PhArrowUp } from '@phosphor-icons/react/dist/ssr/ArrowUp';
import { ArrowUpRightIcon as PhArrowUpRight } from '@phosphor-icons/react/dist/ssr/ArrowUpRight';
import { ArrowUUpLeftIcon as PhArrowUUpLeft } from '@phosphor-icons/react/dist/ssr/ArrowUUpLeft';
import { ArrowUUpRightIcon as PhArrowUUpRight } from '@phosphor-icons/react/dist/ssr/ArrowUUpRight';
import { BookmarkSimpleIcon as PhBookmarkSimple } from '@phosphor-icons/react/dist/ssr/BookmarkSimple';
import { BookOpenIcon as PhBookOpen } from '@phosphor-icons/react/dist/ssr/BookOpen';
import { BooksIcon as PhBooks } from '@phosphor-icons/react/dist/ssr/Books';
import { BrowsersIcon as PhBrowsers } from '@phosphor-icons/react/dist/ssr/Browsers';
import { CameraIcon as PhCamera } from '@phosphor-icons/react/dist/ssr/Camera';
import { CaretDownIcon as PhCaretDown } from '@phosphor-icons/react/dist/ssr/CaretDown';
import { CaretLeftIcon as PhCaretLeft } from '@phosphor-icons/react/dist/ssr/CaretLeft';
import { CaretRightIcon as PhCaretRight } from '@phosphor-icons/react/dist/ssr/CaretRight';
import { CaretUpIcon as PhCaretUp } from '@phosphor-icons/react/dist/ssr/CaretUp';
import { CheckIcon as PhCheck } from '@phosphor-icons/react/dist/ssr/Check';
import { CheckCircleIcon as PhCheckCircle } from '@phosphor-icons/react/dist/ssr/CheckCircle';
import { ChecksIcon as PhChecks } from '@phosphor-icons/react/dist/ssr/Checks';
import { CheckSquareIcon as PhCheckSquare } from '@phosphor-icons/react/dist/ssr/CheckSquare';
import { CircleIcon as PhCircle } from '@phosphor-icons/react/dist/ssr/Circle';
import { ClipboardIcon as PhClipboard } from '@phosphor-icons/react/dist/ssr/Clipboard';
import { ClockIcon as PhClock } from '@phosphor-icons/react/dist/ssr/Clock';
import { ClockCounterClockwiseIcon as PhClockCounterClockwise } from '@phosphor-icons/react/dist/ssr/ClockCounterClockwise';
import { CloudArrowDownIcon as PhCloudArrowDown } from '@phosphor-icons/react/dist/ssr/CloudArrowDown';
import { CloudArrowUpIcon as PhCloudArrowUp } from '@phosphor-icons/react/dist/ssr/CloudArrowUp';
import { CodeIcon as PhCode } from '@phosphor-icons/react/dist/ssr/Code';
import { ColumnsIcon as PhColumns } from '@phosphor-icons/react/dist/ssr/Columns';
import { CompassIcon as PhCompass } from '@phosphor-icons/react/dist/ssr/Compass';
import { CopyIcon as PhCopy } from '@phosphor-icons/react/dist/ssr/Copy';
import { CornersOutIcon as PhCornersOut } from '@phosphor-icons/react/dist/ssr/CornersOut';
import { CropIcon as PhCrop } from '@phosphor-icons/react/dist/ssr/Crop';
import { DatabaseIcon as PhDatabase } from '@phosphor-icons/react/dist/ssr/Database';
import { DeviceMobileIcon as PhDeviceMobile } from '@phosphor-icons/react/dist/ssr/DeviceMobile';
import { DeviceTabletIcon as PhDeviceTablet } from '@phosphor-icons/react/dist/ssr/DeviceTablet';
import { DotsSixVerticalIcon as PhDotsSixVertical } from '@phosphor-icons/react/dist/ssr/DotsSixVertical';
import { DotsThreeIcon as PhDotsThree } from '@phosphor-icons/react/dist/ssr/DotsThree';
import { DotsThreeVerticalIcon as PhDotsThreeVertical } from '@phosphor-icons/react/dist/ssr/DotsThreeVertical';
import { DownloadSimpleIcon as PhDownloadSimple } from '@phosphor-icons/react/dist/ssr/DownloadSimple';
import { EyeIcon as PhEye } from '@phosphor-icons/react/dist/ssr/Eye';
import { EyeSlashIcon as PhEyeSlash } from '@phosphor-icons/react/dist/ssr/EyeSlash';
import { FileCodeIcon as PhFileCode } from '@phosphor-icons/react/dist/ssr/FileCode';
import { FileTextIcon as PhFileText } from '@phosphor-icons/react/dist/ssr/FileText';
import { FilmStripIcon as PhFilmStrip } from '@phosphor-icons/react/dist/ssr/FilmStrip';
import { FlagIcon as PhFlag } from '@phosphor-icons/react/dist/ssr/Flag';
import { FlaskIcon as PhFlask } from '@phosphor-icons/react/dist/ssr/Flask';
import { FloppyDiskIcon as PhFloppyDisk } from '@phosphor-icons/react/dist/ssr/FloppyDisk';
import { FolderIcon as PhFolder } from '@phosphor-icons/react/dist/ssr/Folder';
import { FolderOpenIcon as PhFolderOpen } from '@phosphor-icons/react/dist/ssr/FolderOpen';
import { FrameCornersIcon as PhFrameCorners } from '@phosphor-icons/react/dist/ssr/FrameCorners';
import { FunnelIcon as PhFunnel } from '@phosphor-icons/react/dist/ssr/Funnel';
import { GaugeIcon as PhGauge } from '@phosphor-icons/react/dist/ssr/Gauge';
import { GearSixIcon as PhGearSix } from '@phosphor-icons/react/dist/ssr/GearSix';
import { GlobeIcon as PhGlobe } from '@phosphor-icons/react/dist/ssr/Globe';
import { GraphIcon as PhGraph } from '@phosphor-icons/react/dist/ssr/Graph';
import { HardDriveIcon as PhHardDrive } from '@phosphor-icons/react/dist/ssr/HardDrive';
import { HardDrivesIcon as PhHardDrives } from '@phosphor-icons/react/dist/ssr/HardDrives';
import { HeartIcon as PhHeart } from '@phosphor-icons/react/dist/ssr/Heart';
import { HouseIcon as PhHouse } from '@phosphor-icons/react/dist/ssr/House';
import { ImageIcon as PhImage } from '@phosphor-icons/react/dist/ssr/Image';
import { ImagesSquareIcon as PhImagesSquare } from '@phosphor-icons/react/dist/ssr/ImagesSquare';
import { InfoIcon as PhInfo } from '@phosphor-icons/react/dist/ssr/Info';
import { KeyIcon as PhKey } from '@phosphor-icons/react/dist/ssr/Key';
import { LayoutIcon as PhLayout } from '@phosphor-icons/react/dist/ssr/Layout';
import { LinkIcon as PhLink } from '@phosphor-icons/react/dist/ssr/Link';
import { LinkBreakIcon as PhLinkBreak } from '@phosphor-icons/react/dist/ssr/LinkBreak';
import { ListIcon as PhList } from '@phosphor-icons/react/dist/ssr/List';
import { LockIcon as PhLock } from '@phosphor-icons/react/dist/ssr/Lock';
import { LockOpenIcon as PhLockOpen } from '@phosphor-icons/react/dist/ssr/LockOpen';
import { MagicWandIcon as PhMagicWand } from '@phosphor-icons/react/dist/ssr/MagicWand';
import { MagnifyingGlassIcon as PhMagnifyingGlass } from '@phosphor-icons/react/dist/ssr/MagnifyingGlass';
import { MagnifyingGlassMinusIcon as PhMagnifyingGlassMinus } from '@phosphor-icons/react/dist/ssr/MagnifyingGlassMinus';
import { MagnifyingGlassPlusIcon as PhMagnifyingGlassPlus } from '@phosphor-icons/react/dist/ssr/MagnifyingGlassPlus';
import { MinusIcon as PhMinus } from '@phosphor-icons/react/dist/ssr/Minus';
import { MonitorIcon as PhMonitor } from '@phosphor-icons/react/dist/ssr/Monitor';
import { MoonIcon as PhMoon } from '@phosphor-icons/react/dist/ssr/Moon';
import { PackageIcon as PhPackage } from '@phosphor-icons/react/dist/ssr/Package';
import { PencilSimpleIcon as PhPencilSimple } from '@phosphor-icons/react/dist/ssr/PencilSimple';
import { PlayIcon as PhPlay } from '@phosphor-icons/react/dist/ssr/Play';
import { PlugIcon as PhPlug } from '@phosphor-icons/react/dist/ssr/Plug';
import { PlugsConnectedIcon as PhPlugsConnected } from '@phosphor-icons/react/dist/ssr/PlugsConnected';
import { PlusIcon as PhPlus } from '@phosphor-icons/react/dist/ssr/Plus';
import { QuestionIcon as PhQuestion } from '@phosphor-icons/react/dist/ssr/Question';
import { RocketLaunchIcon as PhRocketLaunch } from '@phosphor-icons/react/dist/ssr/RocketLaunch';
import { RowsPlusBottomIcon as PhRowsPlusBottom } from '@phosphor-icons/react/dist/ssr/RowsPlusBottom';
import { SealCheckIcon as PhSealCheck } from '@phosphor-icons/react/dist/ssr/SealCheck';
import { ShieldCheckIcon as PhShieldCheck } from '@phosphor-icons/react/dist/ssr/ShieldCheck';
import { SidebarIcon as PhSidebar } from '@phosphor-icons/react/dist/ssr/Sidebar';
import { SidebarSimpleIcon as PhSidebarSimple } from '@phosphor-icons/react/dist/ssr/SidebarSimple';
import { SignOutIcon as PhSignOut } from '@phosphor-icons/react/dist/ssr/SignOut';
import { SlidersHorizontalIcon as PhSlidersHorizontal } from '@phosphor-icons/react/dist/ssr/SlidersHorizontal';
import { SparkleIcon as PhSparkle } from '@phosphor-icons/react/dist/ssr/Sparkle';
import { SplitHorizontalIcon as PhSplitHorizontal } from '@phosphor-icons/react/dist/ssr/SplitHorizontal';
import { SquaresFourIcon as PhSquaresFour } from '@phosphor-icons/react/dist/ssr/SquaresFour';
import { StackIcon as PhStack } from '@phosphor-icons/react/dist/ssr/Stack';
import { StarIcon as PhStar } from '@phosphor-icons/react/dist/ssr/Star';
import { SunIcon as PhSun } from '@phosphor-icons/react/dist/ssr/Sun';
import { SwatchesIcon as PhSwatches } from '@phosphor-icons/react/dist/ssr/Swatches';
import { TerminalIcon as PhTerminal } from '@phosphor-icons/react/dist/ssr/Terminal';
import { TextTIcon as PhTextT } from '@phosphor-icons/react/dist/ssr/TextT';
import { TranslateIcon as PhTranslate } from '@phosphor-icons/react/dist/ssr/Translate';
import { TrashIcon as PhTrash } from '@phosphor-icons/react/dist/ssr/Trash';
import { TrayIcon as PhTray } from '@phosphor-icons/react/dist/ssr/Tray';
import { UploadSimpleIcon as PhUploadSimple } from '@phosphor-icons/react/dist/ssr/UploadSimple';
import { UserIcon as PhUser } from '@phosphor-icons/react/dist/ssr/User';
import { WarningIcon as PhWarning } from '@phosphor-icons/react/dist/ssr/Warning';
import { WarningCircleIcon as PhWarningCircle } from '@phosphor-icons/react/dist/ssr/WarningCircle';
import { XIcon as PhX } from '@phosphor-icons/react/dist/ssr/X';
import type { CSSProperties, ReactElement } from 'react';

export type StudioIconWeight = IconWeight;

export const DEFAULT_ICON_WEIGHT: StudioIconWeight = 'regular';
export const DEFAULT_ICON_STROKE_WIDTH = 1.5;

/** 将奇数像素图标尺寸归一至相邻偶数像素（11→12、13→14、15→16、17→18），杜绝半像素发虚。 */
export function normalizeEvenIconSize(size: number): number {
  if (!Number.isFinite(size) || size <= 0) {
    return 16;
  }
  const rounded = Math.round(size);
  if (rounded <= 0) {
    return 16;
  }
  return rounded % 2 === 1 ? rounded + 1 : rounded;
}

export interface StudioIconProps {
  readonly size?: number;
  readonly weight?: StudioIconWeight;
  readonly filled?: boolean;
  /** @deprecated 兼容保留，Phosphor 使用原生字重 `weight` 控制粗细。 */
  readonly strokeWidth?: number;
  readonly className?: string;
  readonly style?: CSSProperties;
}

function createIcon(PhComponent: PhosphorIcon, displayName: string, iconKey: string) {
  function IconComponent(props: StudioIconProps): ReactElement {
    const { size = 16, weight, className, filled = false, style } = props;
    const normalizedSize = normalizeEvenIconSize(size);
    const resolvedWeight: StudioIconWeight =
      weight !== undefined
        ? weight
        : filled
          ? 'fill'
          : normalizedSize >= 28
            ? 'light'
            : DEFAULT_ICON_WEIGHT;
    return (
      <PhComponent
        aria-hidden="true"
        className={className === undefined ? 'psb-icon' : `psb-icon ${className}`}
        data-icon={iconKey}
        focusable="false"
        size={normalizedSize}
        weight={resolvedWeight}
        {...(style !== undefined ? { style } : {})}
      />
    );
  }
  IconComponent.displayName = displayName;
  return IconComponent;
}

// 导入 / 导出 / 同步
export const ImportIcon = createIcon(PhUploadSimple, 'ImportIcon', 'import');
export const DownloadIcon = createIcon(PhDownloadSimple, 'DownloadIcon', 'download');
export const UploadIcon = createIcon(PhUploadSimple, 'UploadIcon', 'upload');
export const CloudSyncIcon = createIcon(PhCloudArrowUp, 'CloudSyncIcon', 'cloud-sync');
export const CloudDownloadIcon = createIcon(
  PhCloudArrowDown,
  'CloudDownloadIcon',
  'cloud-download',
);

// 预览 / 发布
export const EyeIcon = createIcon(PhEye, 'EyeIcon', 'eye');
export const EyeOffIcon = createIcon(PhEyeSlash, 'EyeOffIcon', 'eye-off');
export const PublishIcon = createIcon(PhRocketLaunch, 'PublishIcon', 'publish');

// 方向 / 返回 / 撤销 / 替换 / 导航进出
export const ArrowLeftIcon = createIcon(PhArrowLeft, 'ArrowLeftIcon', 'arrow-left');
export const ArrowRightIcon = createIcon(PhArrowRight, 'ArrowRightIcon', 'arrow-right');
export const ArrowUpIcon = createIcon(PhArrowUp, 'ArrowUpIcon', 'arrow-up');
export const ArrowDownIcon = createIcon(PhArrowDown, 'ArrowDownIcon', 'arrow-down');
export const ArrowUpRightIcon = createIcon(PhArrowUpRight, 'ArrowUpRightIcon', 'arrow-up-right');
export const ChevronLeftIcon = createIcon(PhCaretLeft, 'ChevronLeftIcon', 'chevron-left');
export const ChevronRightIcon = createIcon(PhCaretRight, 'ChevronRightIcon', 'chevron-right');
export const ChevronDownIcon = createIcon(PhCaretDown, 'ChevronDownIcon', 'chevron-down');
export const ChevronUpIcon = createIcon(PhCaretUp, 'ChevronUpIcon', 'chevron-up');
export const UndoIcon = createIcon(PhArrowUUpLeft, 'UndoIcon', 'undo');
export const RedoIcon = createIcon(PhArrowUUpRight, 'RedoIcon', 'redo');
export const ResetIcon = createIcon(PhArrowUUpLeft, 'ResetIcon', 'reset');
export const HistoryRestoreIcon = createIcon(
  PhClockCounterClockwise,
  'HistoryRestoreIcon',
  'history-restore',
);
export const RefreshIcon = createIcon(PhArrowsClockwise, 'RefreshIcon', 'refresh');
export const SwapIcon = createIcon(PhArrowsLeftRight, 'SwapIcon', 'swap');
export const NavAddIcon = createIcon(PhArrowLineUp, 'NavAddIcon', 'nav-add');
export const NavRemoveIcon = createIcon(PhArrowLineDown, 'NavRemoveIcon', 'nav-remove');

// 基础动作与状态
export const CloseIcon = createIcon(PhX, 'CloseIcon', 'close');
export const CheckIcon = createIcon(PhCheck, 'CheckIcon', 'check');
export const CheckCircleIcon = createIcon(PhCheckCircle, 'CheckCircleIcon', 'check-circle');
export const CheckSquareIcon = createIcon(PhCheckSquare, 'CheckSquareIcon', 'check-square');
export const CircleIcon = createIcon(PhCircle, 'CircleIcon', 'circle');
export const PlusIcon = createIcon(PhPlus, 'PlusIcon', 'plus');
export const MinusIcon = createIcon(PhMinus, 'MinusIcon', 'minus');
export const EditIcon = createIcon(PhPencilSimple, 'EditIcon', 'edit');
export const SaveIcon = createIcon(PhFloppyDisk, 'SaveIcon', 'save');
export const TrashIcon = createIcon(PhTrash, 'TrashIcon', 'trash');
export const CopyIcon = createIcon(PhCopy, 'CopyIcon', 'copy');
export const ClipboardIcon = createIcon(PhClipboard, 'ClipboardIcon', 'clipboard');
export const MoreHorizontalIcon = createIcon(PhDotsThree, 'MoreHorizontalIcon', 'more-horizontal');
export const MoreVerticalIcon = createIcon(
  PhDotsThreeVertical,
  'MoreVerticalIcon',
  'more-vertical',
);

// 布局 / 视图 / 缩放
export const PanelLeftIcon = createIcon(PhSidebarSimple, 'PanelLeftIcon', 'panel-left');
export const PanelRightIcon = createIcon(PhSidebar, 'PanelRightIcon', 'panel-right');
export const PanelTopIcon = createIcon(PhBrowsers, 'PanelTopIcon', 'panel-top');
export const PanelBottomIcon = createIcon(PhRowsPlusBottom, 'PanelBottomIcon', 'panel-bottom');
export const ColumnsIcon = createIcon(PhColumns, 'ColumnsIcon', 'columns');
export const SplitDiffIcon = createIcon(PhSplitHorizontal, 'SplitDiffIcon', 'split-diff');
export const GridIcon = createIcon(PhSquaresFour, 'GridIcon', 'grid');
export const ListIcon = createIcon(PhList, 'ListIcon', 'list');
export const MaximizeIcon = createIcon(PhArrowsOutSimple, 'MaximizeIcon', 'maximize');
export const ZoomInIcon = createIcon(PhMagnifyingGlassPlus, 'ZoomInIcon', 'zoom-in');
export const ZoomOutIcon = createIcon(PhMagnifyingGlassMinus, 'ZoomOutIcon', 'zoom-out');
export const FitViewIcon = createIcon(PhCornersOut, 'FitViewIcon', 'fit-view');
export const GripIcon = createIcon(PhDotsSixVertical, 'GripIcon', 'grip');
export const EditViewIcon = createIcon(PhLayout, 'EditViewIcon', 'edit-view');
export const FlowBoardIcon = createIcon(PhGraph, 'FlowBoardIcon', 'flow-board');

// 照片 / 作品 / 组照 / 合集 / 选片
export const PhotoIcon = createIcon(PhImage, 'PhotoIcon', 'photo');
export const PhotosIcon = createIcon(PhImagesSquare, 'PhotosIcon', 'photos');
export const WorksIcon = createIcon(PhFrameCorners, 'WorksIcon', 'works');
export const SeriesIcon = createIcon(PhFilmStrip, 'SeriesIcon', 'series');
export const CollectionIcon = createIcon(PhBooks, 'CollectionIcon', 'collection');
export const LayersIcon = createIcon(PhStack, 'LayersIcon', 'layers');
export const CameraIcon = createIcon(PhCamera, 'CameraIcon', 'camera');
export const ApertureIcon = createIcon(PhAperture, 'ApertureIcon', 'aperture');
export const PlayIcon = createIcon(PhPlay, 'PlayIcon', 'play');
export const StarIcon = createIcon(PhStar, 'StarIcon', 'star');
export const FlagIcon = createIcon(PhFlag, 'FlagIcon', 'flag');
export const RotateCwIcon = createIcon(PhArrowClockwise, 'RotateCwIcon', 'rotate-cw');
export const RotateCcwIcon = createIcon(PhArrowCounterClockwise, 'RotateCcwIcon', 'rotate-ccw');
export const FocusTargetIcon = createIcon(PhFrameCorners, 'FocusTargetIcon', 'focus-target');
export const CropIcon = createIcon(PhCrop, 'CropIcon', 'crop');
export const WatermarkIcon = createIcon(PhShieldCheck, 'WatermarkIcon', 'watermark');
export const SwatchesIcon = createIcon(PhSwatches, 'SwatchesIcon', 'swatches');

// 设备 / 明暗 / 语言 / 链接
export const DesktopIcon = createIcon(PhMonitor, 'DesktopIcon', 'desktop');
export const TabletIcon = createIcon(PhDeviceTablet, 'TabletIcon', 'tablet');
export const MobileIcon = createIcon(PhDeviceMobile, 'MobileIcon', 'mobile');
export const SunIcon = createIcon(PhSun, 'SunIcon', 'sun');
export const MoonIcon = createIcon(PhMoon, 'MoonIcon', 'moon');
export const LanguagesIcon = createIcon(PhTranslate, 'LanguagesIcon', 'languages');
export const GlobeIcon = createIcon(PhGlobe, 'GlobeIcon', 'globe');
export const ExternalLinkIcon = createIcon(PhArrowSquareOut, 'ExternalLinkIcon', 'external-link');
export const LinkIcon = createIcon(PhLink, 'LinkIcon', 'link');
export const UnlinkIcon = createIcon(PhLinkBreak, 'UnlinkIcon', 'unlink');

// AI / 风格 / 安全 / 检查 / 工具
export const SparklesIcon = createIcon(PhSparkle, 'SparklesIcon', 'sparkles');
export const PaletteIcon = createIcon(PhSwatches, 'PaletteIcon', 'palette');
export const ShieldCheckIcon = createIcon(PhShieldCheck, 'ShieldCheckIcon', 'shield-check');
export const ClipboardCheckIcon = createIcon(PhChecks, 'ClipboardCheckIcon', 'clipboard-check');
export const GaugeIcon = createIcon(PhGauge, 'GaugeIcon', 'gauge');
export const PulseIcon = createIcon(PhPlugsConnected, 'PulseIcon', 'pulse');
export const TerminalIcon = createIcon(PhTerminal, 'TerminalIcon', 'terminal');
export const PlugIcon = createIcon(PhPlug, 'PlugIcon', 'plug');
export const KeyIcon = createIcon(PhKey, 'KeyIcon', 'key');
export const LockIcon = createIcon(PhLock, 'LockIcon', 'lock');
export const UnlockIcon = createIcon(PhLockOpen, 'UnlockIcon', 'unlock');
export const FlaskIcon = createIcon(PhFlask, 'FlaskIcon', 'flask');

// 提示 / 实体 / 杂项
export const AlertTriangleIcon = createIcon(PhWarning, 'AlertTriangleIcon', 'alert-triangle');
export const AlertCircleIcon = createIcon(PhWarningCircle, 'AlertCircleIcon', 'alert-circle');
export const InfoIcon = createIcon(PhInfo, 'InfoIcon', 'info');
export const HomeIcon = createIcon(PhHouse, 'HomeIcon', 'home');
export const FolderIcon = createIcon(PhFolder, 'FolderIcon', 'folder');
export const FolderOpenIcon = createIcon(PhFolderOpen, 'FolderOpenIcon', 'folder-open');
export const FileTextIcon = createIcon(PhFileText, 'FileTextIcon', 'file-text');
export const FileCodeIcon = createIcon(PhFileCode, 'FileCodeIcon', 'file-code');
export const CodeIcon = createIcon(PhCode, 'CodeIcon', 'code');
export const ArchiveIcon = createIcon(PhArchive, 'ArchiveIcon', 'archive');
export const BookmarkIcon = createIcon(PhBookmarkSimple, 'BookmarkIcon', 'bookmark');
export const HeartIcon = createIcon(PhHeart, 'HeartIcon', 'heart');
export const BadgeCheckIcon = createIcon(PhSealCheck, 'BadgeCheckIcon', 'badge-check');
export const SearchIcon = createIcon(PhMagnifyingGlass, 'SearchIcon', 'search');
export const SearchCheckIcon = createIcon(PhPlugsConnected, 'SearchCheckIcon', 'search-check');
export const FilterIcon = createIcon(PhFunnel, 'FilterIcon', 'filter');
export const InboxIcon = createIcon(PhTray, 'InboxIcon', 'inbox');
export const ClockIcon = createIcon(PhClock, 'ClockIcon', 'clock');
export const HistoryIcon = createIcon(PhClockCounterClockwise, 'HistoryIcon', 'history');
export const ServerIcon = createIcon(PhHardDrives, 'ServerIcon', 'server');
export const DatabaseIcon = createIcon(PhDatabase, 'DatabaseIcon', 'database');
export const SettingsIcon = createIcon(PhGearSix, 'SettingsIcon', 'settings');
export const PackageIcon = createIcon(PhPackage, 'PackageIcon', 'package');
export const SlidersIcon = createIcon(PhSlidersHorizontal, 'SlidersIcon', 'sliders');
export const WandIcon = createIcon(PhMagicWand, 'WandIcon', 'wand');
export const CompassIcon = createIcon(PhCompass, 'CompassIcon', 'compass');
export const BlocksIcon = createIcon(PhSquaresFour, 'BlocksIcon', 'blocks');
export const LayoutTemplateIcon = createIcon(PhLayout, 'LayoutTemplateIcon', 'layout-template');
export const HardDriveIcon = createIcon(PhHardDrive, 'HardDriveIcon', 'hard-drive');
export const UserIcon = createIcon(PhUser, 'UserIcon', 'user');
export const LogOutIcon = createIcon(PhSignOut, 'LogOutIcon', 'log-out');
export const HelpCircleIcon = createIcon(PhQuestion, 'HelpCircleIcon', 'help-circle');
export const GitBranchIcon = createIcon(PhGraph, 'GitBranchIcon', 'git-branch');
export const BookOpenIcon = createIcon(PhBookOpen, 'BookOpenIcon', 'book-open');
export const TypeIcon = createIcon(PhTextT, 'TypeIcon', 'type');
