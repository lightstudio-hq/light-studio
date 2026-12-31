/**
 * WorkbenchTable——工作台数据表（展示型）。
 *
 * 单元格接受任意节点（缩略图、徽章、按钮组），同时保留阶段 2 的字符串行写法：
 * 没有 `cells` 字段时直接按列 key 取行上的值。选择与行操作只发出回调，
 * 不持有状态；空态占满整行并计入选择 / 操作列。
 */
import { isValidElement, type ReactElement, type ReactNode } from 'react';

import { Checkbox } from './checkbox.js';

export interface WorkbenchTableColumn {
  readonly key: string;
  readonly label: string;
}

export interface WorkbenchTableDataRow {
  readonly id: string;
  readonly cells: Readonly<Record<string, ReactNode>>;
  readonly selected?: boolean;
}

export type WorkbenchTableLegacyRow = Readonly<Record<string, ReactNode>>;

export type WorkbenchTableRow = WorkbenchTableLegacyRow | WorkbenchTableDataRow;

export interface WorkbenchTableSelection {
  readonly selectedIds: readonly string[];
  readonly onToggle: (id: string, selected: boolean) => void;
  readonly onToggleAll?: (selected: boolean) => void;
  readonly rowLabel: string;
  readonly allLabel: string;
}

export interface WorkbenchTableRowAction {
  readonly key: string;
  readonly label: string;
  readonly onSelect: (rowId: string) => void;
  readonly tone?: 'default' | 'danger';
  readonly disabled?: boolean;
}

export interface WorkbenchTableProps {
  readonly columns: readonly WorkbenchTableColumn[];
  readonly rows: readonly WorkbenchTableRow[];
  readonly label?: string;
  readonly rowActions?: readonly WorkbenchTableRowAction[];
  readonly actionsLabel?: string;
  readonly selection?: WorkbenchTableSelection;
  readonly empty?: ReactNode;
}

function isDataRow(row: WorkbenchTableRow): row is WorkbenchTableDataRow {
  const cells = (row as { cells?: unknown }).cells;
  return (
    typeof cells === 'object' && cells !== null && !Array.isArray(cells) && !isValidElement(cells)
  );
}

function rowIdOf(row: WorkbenchTableRow, index: number): string {
  if (isDataRow(row)) {
    return row.id;
  }
  const id = row['id'];
  return typeof id === 'string' ? id : String(index);
}

function cellOf(row: WorkbenchTableRow, key: string): ReactNode {
  if (isDataRow(row)) {
    return row.cells[key] ?? '';
  }
  return row[key] ?? '';
}

export function WorkbenchTable(props: WorkbenchTableProps): ReactElement {
  const { columns, rows, selection, rowActions } = props;
  const selectedSet = new Set(selection?.selectedIds ?? []);
  const allSelected =
    rows.length > 0 && rows.every((row, index) => selectedSet.has(rowIdOf(row, index)));
  const someSelected =
    rows.length > 0 && rows.some((row, index) => selectedSet.has(rowIdOf(row, index)));
  const columnCount =
    columns.length + (selection === undefined ? 0 : 1) + (rowActions === undefined ? 0 : 1);

  return (
    <div className="psb-workbench-table-scroll" data-psb="workbench-table-scroll">
      <table className="psb-workbench-table" data-psb="workbench-table" aria-label={props.label}>
        <thead>
          <tr>
            {selection === undefined ? null : (
              <th className="psb-workbench-table-select" scope="col">
                {selection.onToggleAll === undefined ? null : (
                  <Checkbox
                    ariaLabel={selection.allLabel}
                    checked={allSelected}
                    dataPsb="table-select-all"
                    disabled={rows.length === 0}
                    indeterminate={someSelected && !allSelected}
                    onCheckedChange={(nextChecked) => {
                      selection.onToggleAll?.(nextChecked);
                    }}
                  />
                )}
              </th>
            )}
            {columns.map((column) => (
              <th key={column.key} scope="col">
                {column.label}
              </th>
            ))}
            {rowActions === undefined ? null : (
              <th className="psb-workbench-table-actions-head" scope="col">
                {props.actionsLabel ?? ''}
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && props.empty !== undefined ? (
            <tr className="psb-workbench-table-empty" data-psb="workbench-table-empty">
              <td colSpan={columnCount}>{props.empty}</td>
            </tr>
          ) : (
            rows.map((row, index) => {
              const rowId = rowIdOf(row, index);
              const selected = selectedSet.has(rowId);
              return (
                <tr data-selected={selected ? 'true' : undefined} key={rowId}>
                  {selection === undefined ? null : (
                    <td className="psb-workbench-table-select">
                      <Checkbox
                        ariaLabel={selection.rowLabel}
                        checked={selected}
                        dataPsb="table-select-row"
                        onCheckedChange={(nextChecked) => {
                          selection.onToggle(rowId, nextChecked);
                        }}
                      />
                    </td>
                  )}
                  {columns.map((column) => (
                    <td key={column.key}>{cellOf(row, column.key)}</td>
                  ))}
                  {rowActions === undefined ? null : (
                    <td className="psb-workbench-table-actions">
                      {rowActions.map((action) => (
                        <button
                          className={
                            action.tone === 'danger'
                              ? 'psb-button psb-button--subtle psb-button--danger psb-button--sm'
                              : 'psb-button psb-button--subtle psb-button--sm'
                          }
                          data-action={action.key}
                          data-psb="table-row-action"
                          disabled={action.disabled === true}
                          key={action.key}
                          onClick={() => {
                            action.onSelect(rowId);
                          }}
                          type="button"
                        >
                          {action.label}
                        </button>
                      ))}
                    </td>
                  )}
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}
