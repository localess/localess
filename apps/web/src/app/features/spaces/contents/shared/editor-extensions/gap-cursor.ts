import { Extension } from '@tiptap/core';
import { gapCursor } from '@tiptap/pm/gapcursor';

/**
 * A place for the cursor where no text is: before a table that starts the field and after one that ends it, with the
 * arrow keys or a click. Typing there starts a paragraph. Without it nothing could be written next to such a table.
 */
export const GapCursor = Extension.create({
  name: 'gapCursor',
  addProseMirrorPlugins: () => [gapCursor()],
});
