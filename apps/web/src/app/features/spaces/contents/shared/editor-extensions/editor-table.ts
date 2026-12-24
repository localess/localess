import type { Editor } from '@tiptap/core';
import { Table } from '@tiptap/extension-table';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import { addRowAfter, addRowBefore, isInTable, selectedRect } from '@tiptap/pm/tables';

export type ColumnAlign = 'left' | 'center' | 'right';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    editorTable: {
      /** Aligns every cell of the selected columns; `null` clears it. */
      setColumnAlign: (align: ColumnAlign | null) => ReturnType;
    };
  }
}

/** The cells of the selected columns, from the first row to the last, with their positions in the document. */
function selectedColumnCells(state: EditorState): { pos: number; node: ProseMirrorNode }[] {
  const { map, table, tableStart, left, right } = selectedRect(state);
  return map.cellsInRect({ left, right, top: 0, bottom: map.height }).map(pos => ({ pos: tableStart + pos, node: table.nodeAt(pos)! }));
}

/** Gives the cells of a row just added the alignment of their column, which ProseMirror leaves out. */
function alignRow(tr: Transaction, tablePos: number, row: number, from: number): void {
  const table = tr.doc.nodeAt(tablePos)!;
  const aligns: unknown[] = [];
  table.child(from).forEach(cell => aligns.push(cell.attrs['align']));
  let pos = tablePos + 1;
  for (let index = 0; index < row; index++) pos += table.child(index).nodeSize;
  table.child(row).forEach((cell, offset, index) => {
    if (aligns[index] && !cell.attrs['align']) tr.setNodeAttribute(pos + 1 + offset, 'align', aligns[index]);
  });
}

/**
 * The table of both field editors. A column has one alignment, as in markdown: {@link Commands.setColumnAlign} sets it
 * for all its cells, and a new row takes it over.
 */
export const EditorTable = Table.extend({
  addCommands() {
    return {
      ...this.parent?.(),
      addRowBefore:
        () =>
        ({ state, dispatch }) => {
          if (!isInTable(state)) return false;
          const { tableStart, top } = selectedRect(state);
          return addRowBefore(
            state,
            dispatch &&
              (tr => {
                alignRow(tr, tableStart - 1, top, top + 1);
                dispatch(tr);
              }),
          );
        },
      addRowAfter:
        () =>
        ({ state, dispatch }) => {
          if (!isInTable(state)) return false;
          const { tableStart, bottom } = selectedRect(state);
          return addRowAfter(
            state,
            dispatch &&
              (tr => {
                alignRow(tr, tableStart - 1, bottom, bottom - 1);
                dispatch(tr);
              }),
          );
        },
      setColumnAlign:
        align =>
        ({ state, tr, dispatch }) => {
          if (!isInTable(state)) return false;
          if (dispatch) selectedColumnCells(state).forEach(({ pos }) => tr.setNodeAttribute(pos, 'align', align));
          return true;
        },
    };
  },
});

/** What the table menu shows for the cursor's place. */
export interface TableState {
  /** The alignment of the cursor's column; `null` for none. */
  align: ColumnAlign | null;
  /** The first row holds header cells. */
  hasHeader: boolean;
  /** The cursor is in that header row, which nothing goes above. */
  inHeader: boolean;
}

/** The state of the table around the cursor, or `null` outside of one. */
export function readTableState(editor: Editor): TableState | null {
  const { state } = editor;
  if (!isInTable(state)) return null;
  const { table, top } = selectedRect(state);
  const hasHeader = isHeaderRow(table.child(0));
  return {
    align: (selectedColumnCells(state)[0]?.node.attrs['align'] as ColumnAlign | undefined) ?? null,
    hasHeader,
    inHeader: hasHeader && top === 0,
  };
}

function isHeaderRow(row: ProseMirrorNode): boolean {
  let header = true;
  row.forEach(cell => (header &&= cell.type.name === 'tableHeader'));
  return header;
}
