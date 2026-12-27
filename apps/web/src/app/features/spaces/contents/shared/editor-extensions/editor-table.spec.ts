import { Editor } from '@tiptap/core';

import { createRichTextExtensions } from '../rich-text-editor/rich-text-extensions';
import { readTableState } from './editor-table';

describe('EditorTable', () => {
  let editor: Editor;

  beforeEach(() => {
    editor = new Editor({ extensions: createRichTextExtensions() });
    editor.commands.setContent('<table><tr><th>a</th><th>b</th></tr><tr><td>c</td><td>d</td></tr></table>');
  });

  afterEach(() => editor.destroy());

  /** Puts the cursor into the cell with this text. */
  function goTo(text: string): void {
    editor.state.doc.descendants((node, pos) => {
      if (node.text === text) editor.commands.setTextSelection(pos);
    });
  }

  /** Per row, `text:align` of every cell, in capitals for a header. */
  function cells(): string[] {
    const rows: string[] = [];
    editor.state.doc.descendants(node => {
      if (node.type.name !== 'tableRow') return;
      const row: string[] = [];
      node.forEach(cell => {
        const text = cell.type.name === 'tableHeader' ? cell.textContent.toUpperCase() || 'H' : cell.textContent || '-';
        row.push(cell.attrs['align'] ? `${text}:${cell.attrs['align']}` : text);
      });
      rows.push(row.join(' '));
    });
    return rows;
  }

  it('aligns a whole column, and clears it', () => {
    goTo('d');
    editor.commands.setColumnAlign('right');
    expect(cells()).toEqual(['A B:right', 'c d:right']);

    goTo('b');
    editor.commands.setColumnAlign(null);
    expect(cells()).toEqual(['A B', 'c d']);
  });

  it('gives a new row the alignment of its columns', () => {
    goTo('d');
    editor.commands.setColumnAlign('right');
    editor.commands.addRowAfter();
    expect(cells()).toEqual(['A B:right', 'c d:right', '- -:right']);

    editor.commands.addRowBefore();
    expect(cells()).toEqual(['A B:right', '- -:right', 'c d:right', '- -:right']);
  });

  it('adds a plain row below the header', () => {
    goTo('b');
    editor.commands.addRowAfter();
    expect(cells()).toEqual(['A B', '- -', 'c d']);
  });

  it('undoes a new row in one step', () => {
    goTo('d');
    editor.commands.setColumnAlign('right');
    editor.commands.addRowAfter();
    editor.commands.undo();
    expect(cells()).toHaveLength(2);
  });

  it('reports the table around the cursor', () => {
    goTo('b');
    expect(readTableState(editor)).toEqual({ align: null, hasHeader: true, inHeader: true });

    goTo('d');
    editor.commands.setColumnAlign('center');
    expect(readTableState(editor)).toEqual({ align: 'center', hasHeader: true, inHeader: false });

    editor.commands.toggleHeaderRow();
    expect(readTableState(editor)).toEqual({ align: 'center', hasHeader: false, inHeader: false });
  });

  it('does nothing outside of a table', () => {
    editor.commands.setContent('<p>a</p>');

    expect(readTableState(editor)).toBeNull();
    expect(editor.commands.setColumnAlign('left')).toBe(false);
    expect(editor.commands.addRowAfter()).toBe(false);
    expect(editor.commands.addRowBefore()).toBe(false);
  });
});
