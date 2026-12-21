/**
 * 统一语义图标层（ADR-0120 / D-321）。
 *
 * 全仓唯一允许直接 import `lucide-react` 的模块之一（与 `nav-icon.tsx` 同属 `@psb/ui-kit`）。
 * 锁定全站唯一视觉体系：`24×24` 视框、圆角端点与 `1.75` 默认描边粗细，颜色跟随 `currentColor`。
 * 图标默认仅作视觉辅助（`aria-hidden="true"`、`focusable="false"`），可访问名由按钮或文字承载。
 */
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  BadgeCheck,
  Blocks,
  Bookmark,
  BookOpen,
  Camera,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Circle,
  Clipboard,
  ClipboardCheck,
  Clock,
  CloudDownload,
  CloudUpload,
  Code2,
  Columns2,
  Compass,
  Copy,
  Crop,
  Crosshair,
  Database,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileCode,
  FileText,
  Filter,
  Flag,
  Folder,
  FolderOpen,
  GalleryHorizontalEnd,
  Gauge,
  GitBranch,
  Globe,
  GripVertical,
  HardDrive,
  Heart,
  HelpCircle,
  History,
  Home,
  Image,
  Images,
  Inbox,
  Info,
  KeyRound,
  Languages,
  Layers,
  LayoutGrid,
  LayoutTemplate,
  Link2,
  List,
  Lock,
  LogOut,
  Maximize2,
  Minus,
  Monitor,
  Moon,
  MoreHorizontal,
  MoreVertical,
  Package,
  Palette,
  PanelBottom,
  PanelLeft,
  PanelRight,
  PanelTop,
  Pencil,
  Play,
  Plug,
  Plus,
  Redo2,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Save,
  Scan,
  Search,
  SearchCheck,
  Send,
  Server,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  SplitSquareHorizontal,
  Stamp,
  Star,
  Sun,
  Tablet,
  Terminal,
  Trash2,
  Undo2,
  Unlink,
  Unlock,
  Upload,
  User,
  Wand2,
  X,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from 'lucide-react';
import type { CSSProperties, ReactElement } from 'react';

export const DEFAULT_ICON_STROKE_WIDTH = 1.75;

export interface StudioIconProps {
  readonly size?: number;
  readonly strokeWidth?: number;
  readonly className?: string;
  readonly filled?: boolean;
  readonly style?: CSSProperties;
}

function createIcon(LucideComponent: LucideIcon, displayName: string) {
  function IconComponent(props: StudioIconProps): ReactElement {
    const {
      size = 16,
      strokeWidth = DEFAULT_ICON_STROKE_WIDTH,
      className,
      filled = false,
      style,
    } = props;
    return (
      <LucideComponent
        aria-hidden="true"
        className={className === undefined ? 'psb-icon' : `psb-icon ${className}`}
        fill={filled ? 'currentColor' : 'none'}
        focusable="false"
        size={size}
        strokeWidth={strokeWidth}
        style={style}
      />
    );
  }
  IconComponent.displayName = displayName;
  return IconComponent;
}

// 导入 / 导出 / 同步（I-H01：导入统一向下进托盘）
export const ImportIcon = createIcon(Download, 'ImportIcon');
export const DownloadIcon = createIcon(Download, 'DownloadIcon');
export const UploadIcon = createIcon(Upload, 'UploadIcon');
export const CloudSyncIcon = createIcon(CloudUpload, 'CloudSyncIcon');
export const CloudDownloadIcon = createIcon(CloudDownload, 'CloudDownloadIcon');

// 预览 / 发布（I-H02：预览用眼睛，发布用发出）
export const EyeIcon = createIcon(Eye, 'EyeIcon');
export const EyeOffIcon = createIcon(EyeOff, 'EyeOffIcon');
export const PublishIcon = createIcon(Send, 'PublishIcon');

// 方向 / 返回 / 撤销 / 替换（I-H03：换图统一双向箭头）
export const ArrowLeftIcon = createIcon(ArrowLeft, 'ArrowLeftIcon');
export const ArrowRightIcon = createIcon(ArrowRight, 'ArrowRightIcon');
export const ArrowUpIcon = createIcon(ArrowUp, 'ArrowUpIcon');
export const ArrowDownIcon = createIcon(ArrowDown, 'ArrowDownIcon');
export const ArrowUpRightIcon = createIcon(ArrowUpRight, 'ArrowUpRightIcon');
export const ChevronLeftIcon = createIcon(ChevronLeft, 'ChevronLeftIcon');
export const ChevronRightIcon = createIcon(ChevronRight, 'ChevronRightIcon');
export const ChevronDownIcon = createIcon(ChevronDown, 'ChevronDownIcon');
export const ChevronUpIcon = createIcon(ChevronUp, 'ChevronUpIcon');
export const UndoIcon = createIcon(Undo2, 'UndoIcon');
export const RedoIcon = createIcon(Redo2, 'RedoIcon');
export const HistoryRestoreIcon = createIcon(RotateCcw, 'HistoryRestoreIcon');
export const RefreshIcon = createIcon(RefreshCw, 'RefreshIcon');
export const SwapIcon = createIcon(ArrowLeftRight, 'SwapIcon');

// 基础动作与状态
export const CloseIcon = createIcon(X, 'CloseIcon');
export const CheckIcon = createIcon(Check, 'CheckIcon');
export const CheckCircleIcon = createIcon(CheckCircle2, 'CheckCircleIcon');
export const CheckSquareIcon = createIcon(CheckSquare, 'CheckSquareIcon');
export const CircleIcon = createIcon(Circle, 'CircleIcon');
export const PlusIcon = createIcon(Plus, 'PlusIcon');
export const MinusIcon = createIcon(Minus, 'MinusIcon');
export const EditIcon = createIcon(Pencil, 'EditIcon');
export const SaveIcon = createIcon(Save, 'SaveIcon');
export const TrashIcon = createIcon(Trash2, 'TrashIcon');
export const CopyIcon = createIcon(Copy, 'CopyIcon');
export const ClipboardIcon = createIcon(Clipboard, 'ClipboardIcon');
export const MoreHorizontalIcon = createIcon(MoreHorizontal, 'MoreHorizontalIcon');
export const MoreVerticalIcon = createIcon(MoreVertical, 'MoreVerticalIcon');

// 布局 / 视图 / 缩放
export const PanelLeftIcon = createIcon(PanelLeft, 'PanelLeftIcon');
export const PanelRightIcon = createIcon(PanelRight, 'PanelRightIcon');
export const PanelTopIcon = createIcon(PanelTop, 'PanelTopIcon');
export const PanelBottomIcon = createIcon(PanelBottom, 'PanelBottomIcon');
export const ColumnsIcon = createIcon(Columns2, 'ColumnsIcon');
export const SplitDiffIcon = createIcon(SplitSquareHorizontal, 'SplitDiffIcon');
export const GridIcon = createIcon(LayoutGrid, 'GridIcon');
export const ListIcon = createIcon(List, 'ListIcon');
export const MaximizeIcon = createIcon(Maximize2, 'MaximizeIcon');
export const ZoomInIcon = createIcon(ZoomIn, 'ZoomInIcon');
export const ZoomOutIcon = createIcon(ZoomOut, 'ZoomOutIcon');
export const FitViewIcon = createIcon(Scan, 'FitViewIcon');
export const GripIcon = createIcon(GripVertical, 'GripIcon');

// 照片 / 作品 / 选片（I-H03：星形仅用于照片评分）
export const PhotoIcon = createIcon(Image, 'PhotoIcon');
export const PhotosIcon = createIcon(Images, 'PhotosIcon');
export const WorksIcon = createIcon(GalleryHorizontalEnd, 'WorksIcon');
export const SeriesIcon = createIcon(Layers, 'SeriesIcon');
export const LayersIcon = createIcon(Layers, 'LayersIcon');
export const CameraIcon = createIcon(Camera, 'CameraIcon');
export const PlayIcon = createIcon(Play, 'PlayIcon');
export const StarIcon = createIcon(Star, 'StarIcon');
export const FlagIcon = createIcon(Flag, 'FlagIcon');
export const RotateCwIcon = createIcon(RotateCw, 'RotateCwIcon');
export const RotateCcwIcon = createIcon(RotateCcw, 'RotateCcwIcon');
export const FocusTargetIcon = createIcon(Crosshair, 'FocusTargetIcon');
export const CropIcon = createIcon(Crop, 'CropIcon');
export const WatermarkIcon = createIcon(Stamp, 'WatermarkIcon');

// 设备 / 明暗 / 语言 / 链接（I-H03：语言用 Languages，网站用 Globe，远程接口用 Plug）
export const DesktopIcon = createIcon(Monitor, 'DesktopIcon');
export const TabletIcon = createIcon(Tablet, 'TabletIcon');
export const MobileIcon = createIcon(Smartphone, 'MobileIcon');
export const SunIcon = createIcon(Sun, 'SunIcon');
export const MoonIcon = createIcon(Moon, 'MoonIcon');
export const LanguagesIcon = createIcon(Languages, 'LanguagesIcon');
export const GlobeIcon = createIcon(Globe, 'GlobeIcon');
export const ExternalLinkIcon = createIcon(ExternalLink, 'ExternalLinkIcon');
export const LinkIcon = createIcon(Link2, 'LinkIcon');
export const UnlinkIcon = createIcon(Unlink, 'UnlinkIcon');

// AI / 风格 / 安全 / 检查 / 工具（I-H03：消除一标多义）
export const SparklesIcon = createIcon(Sparkles, 'SparklesIcon');
export const PaletteIcon = createIcon(Palette, 'PaletteIcon');
export const ShieldCheckIcon = createIcon(ShieldCheck, 'ShieldCheckIcon');
export const ClipboardCheckIcon = createIcon(ClipboardCheck, 'ClipboardCheckIcon');
export const GaugeIcon = createIcon(Gauge, 'GaugeIcon');
export const TerminalIcon = createIcon(Terminal, 'TerminalIcon');
export const PlugIcon = createIcon(Plug, 'PlugIcon');
export const KeyIcon = createIcon(KeyRound, 'KeyIcon');
export const LockIcon = createIcon(Lock, 'LockIcon');
export const UnlockIcon = createIcon(Unlock, 'UnlockIcon');

// 提示 / 实体 / 杂项
export const AlertTriangleIcon = createIcon(AlertTriangle, 'AlertTriangleIcon');
export const AlertCircleIcon = createIcon(AlertCircle, 'AlertCircleIcon');
export const InfoIcon = createIcon(Info, 'InfoIcon');
export const HomeIcon = createIcon(Home, 'HomeIcon');
export const FolderIcon = createIcon(Folder, 'FolderIcon');
export const FolderOpenIcon = createIcon(FolderOpen, 'FolderOpenIcon');
export const FileTextIcon = createIcon(FileText, 'FileTextIcon');
export const FileCodeIcon = createIcon(FileCode, 'FileCodeIcon');
export const CodeIcon = createIcon(Code2, 'CodeIcon');
export const ArchiveIcon = createIcon(Archive, 'ArchiveIcon');
export const BookmarkIcon = createIcon(Bookmark, 'BookmarkIcon');
export const HeartIcon = createIcon(Heart, 'HeartIcon');
export const BadgeCheckIcon = createIcon(BadgeCheck, 'BadgeCheckIcon');
export const SearchIcon = createIcon(Search, 'SearchIcon');
export const SearchCheckIcon = createIcon(SearchCheck, 'SearchCheckIcon');
export const FilterIcon = createIcon(Filter, 'FilterIcon');
export const InboxIcon = createIcon(Inbox, 'InboxIcon');
export const ClockIcon = createIcon(Clock, 'ClockIcon');
export const HistoryIcon = createIcon(History, 'HistoryIcon');
export const ServerIcon = createIcon(Server, 'ServerIcon');
export const DatabaseIcon = createIcon(Database, 'DatabaseIcon');
export const SettingsIcon = createIcon(Settings, 'SettingsIcon');
export const PackageIcon = createIcon(Package, 'PackageIcon');
export const SlidersIcon = createIcon(SlidersHorizontal, 'SlidersIcon');
export const WandIcon = createIcon(Wand2, 'WandIcon');
export const CompassIcon = createIcon(Compass, 'CompassIcon');
export const BlocksIcon = createIcon(Blocks, 'BlocksIcon');
export const LayoutTemplateIcon = createIcon(LayoutTemplate, 'LayoutTemplateIcon');
export const HardDriveIcon = createIcon(HardDrive, 'HardDriveIcon');
export const UserIcon = createIcon(User, 'UserIcon');
export const LogOutIcon = createIcon(LogOut, 'LogOutIcon');
export const HelpCircleIcon = createIcon(HelpCircle, 'HelpCircleIcon');
export const GitBranchIcon = createIcon(GitBranch, 'GitBranchIcon');
export const BookOpenIcon = createIcon(BookOpen, 'BookOpenIcon');
