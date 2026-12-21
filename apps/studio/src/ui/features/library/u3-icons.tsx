/**
 * U3 语义图标适配层：统一转发 `@psb/ui-kit` 的 Lucide 图标（ADR-0120 / D-321）。
 *
 * - `IconUpload` / `IconImport` 统一映射为向下进托盘的 `ImportIcon`（修复 I-H01 方向分裂）；
 * - `IconSwapPhoto` 映射为双向替换箭头 `SwapIcon`（修复 I-H03 换图缺替换箭头）；
 * - 全部图标共享唯一 `24×24` 视框与 `1.75` 默认描边粗细（修复 I-M02）。
 */
export {
  ArrowLeftIcon as IconArrowLeft,
  CameraIcon as IconCamera,
  CheckIcon as IconCheck,
  ChevronDownIcon as IconChevronDown,
  ChevronRightIcon as IconChevronRight,
  FolderIcon as IconFolder,
  GridIcon as IconGrid,
  HistoryRestoreIcon as IconUndoArrow,
  ImportIcon as IconImport,
  ImportIcon as IconUpload,
  ListIcon as IconList,
  MaximizeIcon as IconFullscreen,
  PanelRightIcon as IconPanelRight,
  EditIcon as IconPencil,
  PlusIcon as IconPlus,
  SearchIcon as IconSearch,
  SeriesIcon as IconSeriesStack,
  SwapIcon as IconSwapPhoto,
  TrashIcon as IconTrash,
  ZoomInIcon as IconZoomIn,
} from '@psb/ui-kit';
