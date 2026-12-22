import { TestBed } from '@angular/core/testing';
import { AssetFileType, Space } from '@localess/shared';
import { HlmDialogService } from '@spartan-ng/helm/dialog';
import { Editor } from '@tiptap/core';
import { of } from 'rxjs';
import { vi } from 'vitest';

import { createMarkdownExtensions } from '../markdown-editor/markdown-extensions';
import { createRichTextExtensions } from '../rich-text-editor/rich-text-extensions';
import { EditorToolbarComponent, readActiveState, TOOLBAR_REQUIRED_MARKS, TOOLBAR_REQUIRED_NODES } from './editor-toolbar.component';

describe('EditorToolbarComponent', () => {
  const open = vi.fn();

  beforeEach(() => {
    open.mockReset();
    TestBed.configureTestingModule({ providers: [{ provide: HlmDialogService, useValue: { open } }] });
  });

  function setup(
    content = 'plain text',
    extensions: () => ReturnType<typeof createMarkdownExtensions> | ReturnType<typeof createRichTextExtensions> = createMarkdownExtensions,
  ) {
    const editor = new Editor({ extensions: extensions() });
    editor.commands.setContent(content);
    const fixture = TestBed.createComponent(EditorToolbarComponent);
    fixture.componentRef.setInput('editor', editor);
    fixture.componentRef.setInput('space', { id: 'space-1' } as Space);
    fixture.detectChanges();
    return { component: fixture.componentInstance, fixture, editor };
  }

  /** The toolbar as the markdown editor renders it in source mode: visible, but nothing behind it. */
  function setupWithoutEditor(disabled = true) {
    const fixture = TestBed.createComponent(EditorToolbarComponent);
    fixture.componentRef.setInput('editor', null);
    fixture.componentRef.setInput('space', { id: 'space-1' } as Space);
    fixture.componentRef.setInput('disabled', disabled);
    fixture.detectChanges();
    return { component: fixture.componentInstance, fixture };
  }

  function buttons(fixture: { nativeElement: HTMLElement }) {
    return Array.from(fixture.nativeElement.querySelectorAll('button'));
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('active state', () => {
    it('reports the marks and nodes at the cursor', () => {
      const { component, editor } = setup();

      editor.commands.selectAll();
      editor.commands.toggleBold();

      expect(component.active()['bold']).toBe(true);
      expect(component.active()['italic']).toBe(false);
      editor.destroy();
    });

    /**
     * The reason active state is a signal at all: ngx-tiptap marks its own host view for check on
     * each transaction, which never reaches this child component, and the `editor` input keeps the
     * same reference. Without the `transaction` subscription the buttons would freeze on whatever
     * they showed at first render.
     */
    it('refreshes when the editor changes after first render', () => {
      const { component, editor } = setup();
      expect(component.active()['heading1']).toBe(false);

      editor.commands.setContent('## a heading', { contentType: 'markdown' });
      editor.commands.selectAll();

      expect(component.active()['heading1']).toBe(false);
      expect(component.active()['heading2']).toBe(true);
      editor.destroy();
    });

    it('stops listening once the component is destroyed', () => {
      const { fixture, editor } = setup();
      const offSpy = vi.spyOn(editor, 'off');

      fixture.destroy();

      expect(offSpy).toHaveBeenCalledWith('transaction', expect.any(Function));
      // The editor itself belongs to the host component, so the toolbar must not destroy it.
      expect(editor.isDestroyed).toBe(false);
      editor.destroy();
    });
  });

  /**
   * The markdown editor renders the toolbar in source mode as well, so the input group's addon row
   * keeps its height instead of ~18 wrapping buttons appearing and disappearing on every switch.
   * That means the toolbar has to survive having no editor, since one is only built for WYSIWYG.
   */
  describe('inert state', () => {
    it('renders its full set of buttons even with no editor', () => {
      const { fixture } = setupWithoutEditor();

      expect(buttons(fixture).length).toBe(21);
    });

    it('disables every button when there is no editor', () => {
      const { component, fixture } = setupWithoutEditor();

      expect(component.inert()).toBe(true);
      expect(buttons(fixture).every(button => button.disabled)).toBe(true);
    });

    it('is inert even when the host has not asked for it, if the editor is missing', () => {
      const { component } = setupWithoutEditor(false);

      expect(component.inert()).toBe(true);
    });

    it('reports no active marks without an editor', () => {
      const { component } = setupWithoutEditor();

      expect(component.active()).toEqual({});
    });

    it('does not throw when a command is issued with no editor behind it', () => {
      const { component, fixture } = setupWithoutEditor();
      vi.stubGlobal('prompt', vi.fn().mockReturnValue('https://example.com'));

      expect(() => buttons(fixture).forEach(button => button.click())).not.toThrow();
      expect(() => component.setLink()).not.toThrow();
    });

    it('disables the buttons for a read-only field even with an editor present', () => {
      const { fixture, editor } = setup();
      fixture.componentRef.setInput('disabled', true);
      fixture.detectChanges();

      expect(fixture.componentInstance.inert()).toBe(true);
      expect(buttons(fixture).every(button => button.disabled)).toBe(true);
      editor.destroy();
    });

    it('enables the buttons for an editable field', () => {
      const { component, fixture, editor } = setup();

      expect(component.inert()).toBe(false);
      // All but the alternative text, which needs a selected image.
      expect(
        buttons(fixture)
          .filter(button => button.disabled)
          .map(button => button.getAttribute('aria-label')),
      ).toEqual(['Alternative Text']);
      editor.destroy();
    });
  });

  describe('readActiveState', () => {
    it('covers every button the toolbar renders', () => {
      const editor = new Editor({ extensions: createMarkdownExtensions() });

      expect(Object.keys(readActiveState(editor)).sort()).toEqual(
        [
          'blockquote',
          'bold',
          'bulletList',
          'code',
          'codeBlock',
          'heading1',
          'heading2',
          'heading3',
          'heading4',
          'heading5',
          'heading6',
          'image',
          'italic',
          'link',
          'orderedList',
          'paragraph',
          'strike',
          'table',
          'underline',
        ].sort(),
      );
      editor.destroy();
    });
  });

  describe('setLink', () => {
    it('sets the link to the entered url', () => {
      const { component, editor } = setup();
      vi.stubGlobal('prompt', vi.fn().mockReturnValue('https://example.com'));

      component.setLink();

      expect(editor.getAttributes('link')['href']).toBe('https://example.com');
      editor.destroy();
    });

    it('does nothing when the prompt is cancelled', () => {
      const { component, editor } = setup();
      editor.chain().focus().selectAll().setLink({ href: 'https://example.com' }).run();
      vi.stubGlobal('prompt', vi.fn().mockReturnValue(null));

      component.setLink();

      expect(editor.getAttributes('link')['href']).toBe('https://example.com');
      editor.destroy();
    });

    it('clears the link for an empty url', () => {
      const { component, editor } = setup();
      editor.chain().focus().selectAll().setLink({ href: 'https://example.com' }).run();
      vi.stubGlobal('prompt', vi.fn().mockReturnValue(''));

      component.setLink();

      expect(editor.getAttributes('link')['href']).toBeUndefined();
      editor.destroy();
    });
  });

  describe('images', () => {
    it('offers the images of the space, and puts the picked one at the cursor', () => {
      const { component, editor } = setup('<p>Our team: </p>', createRichTextExtensions);
      editor.commands.focus('end');
      open.mockReturnValue({ closed$: of([{ id: 'a1', name: 'team', alt: 'A team' }]) });

      component.pickImage();

      expect(open.mock.calls[0][1].context).toEqual({ spaceId: 'space-1', multiple: false, fileType: AssetFileType.IMAGE });
      expect(open.mock.calls[0][1].restoreFocus).toBe(editor.view.dom);
      expect(editor.getJSON().content?.[0].content?.[1]).toMatchObject({
        type: 'image',
        attrs: { asset: { kind: 'asset', uri: 'a1' }, alt: 'A team' },
      });
      editor.destroy();
    });

    it('changes nothing when the dialog is dismissed', () => {
      const { component, editor } = setup();
      open.mockReturnValue({ closed$: of(undefined) });

      component.pickImage();

      expect(editor.getText()).toBe('plain text');
      editor.destroy();
    });

    it('changes and clears the alternative text of the selected image', () => {
      const { component, editor } = setup('<p><img data-asset="a1" alt="old"></p>', createRichTextExtensions);
      const prompt = vi.fn().mockReturnValue('new');
      vi.stubGlobal('prompt', prompt);

      component.editImageAlt();
      expect(prompt).not.toHaveBeenCalled();

      editor.commands.setNodeSelection(1);
      component.editImageAlt();
      expect(prompt).toHaveBeenCalledWith('Alternative text', 'old');
      expect(editor.getAttributes('image')).toMatchObject({ alt: 'new', asset: { kind: 'asset', uri: 'a1' } });

      prompt.mockReturnValue(null);
      component.editImageAlt();
      expect(editor.getAttributes('image')['alt']).toBe('new');

      prompt.mockReturnValue(' ');
      component.editImageAlt();
      expect(editor.getAttributes('image')['alt']).toBeNull();
      editor.destroy();
    });
  });

  describe('table menu', () => {
    const items = () => Array.from(document.querySelectorAll('[hlmDropdownMenuItem]')).map(item => item.textContent?.trim());
    const openMenu = (fixture: { nativeElement: HTMLElement; detectChanges: () => void }) => {
      fixture.nativeElement.querySelector<HTMLButtonElement>('button[aria-label="Table"]')!.click();
      fixture.detectChanges();
    };

    it('offers only to insert a table outside of one', () => {
      const { fixture, editor } = setup('<p>a</p>', createRichTextExtensions);

      openMenu(fixture);
      expect(items()).toEqual(['Insert table']);
      document.querySelector<HTMLButtonElement>('[hlmDropdownMenuItem]')!.click();

      expect(editor.isActive('table')).toBe(true);
      expect(editor.view.dom.querySelectorAll('tr')).toHaveLength(3);
      expect(editor.view.dom.querySelectorAll('th')).toHaveLength(3);
      editor.destroy();
    });

    it('keeps a selected image or text when a table is inserted', () => {
      const { component, editor } = setup('<p>Meet <img data-asset="a1"> us</p>', createRichTextExtensions);

      editor.commands.setNodeSelection(6);
      component.insertTable();
      expect(editor.view.dom.querySelectorAll('img[data-asset="a1"]')).toHaveLength(1);

      editor.commands.selectAll();
      component.insertTable();
      expect(editor.getText()).toContain('Meet');
      expect(editor.view.dom.querySelectorAll('table')).toHaveLength(2);
      editor.destroy();
    });

    it('offers the changes of a table inside one, a header row only where it is optional', () => {
      const rich = setup('<table><tr><td>a</td></tr></table>', createRichTextExtensions);
      rich.editor.commands.setTextSelection(4);
      rich.fixture.detectChanges();
      openMenu(rich.fixture);
      expect(items()).toEqual([
        'Add row above',
        'Add row below',
        'Delete row',
        'Add column left',
        'Add column right',
        'Delete column',
        'Align column left',
        'Align column center',
        'Align column right',
        'Header row',
        'Delete table',
      ]);
      rich.fixture.destroy();
      rich.editor.destroy();

      const markdown = setup('<table><tr><th>a</th></tr></table>');
      markdown.editor.commands.setTextSelection(4);
      markdown.fixture.detectChanges();
      openMenu(markdown.fixture);
      expect(items()).not.toContain('Header row');
      markdown.editor.destroy();
    });

    it('clears the alignment a column already has', () => {
      const { component, editor } = setup('<table><tr><td>a</td></tr></table>', createRichTextExtensions);
      editor.commands.setTextSelection(4);

      component.alignColumn('right');
      expect(component.table()?.align).toBe('right');
      component.alignColumn('right');
      expect(component.table()?.align).toBeNull();
      editor.destroy();
    });
  });

  /**
   * The toolbar exists to keep the RICH_TEXT and MARKDOWN editors in sync, so every type its
   * buttons act on has to be in both schemas. This asserts it for the markdown set; the rich text
   * set is asserted against the same two lists in its own spec.
   */
  it('has every mark and node its buttons act on in the markdown schema', () => {
    const editor = new Editor({ extensions: createMarkdownExtensions() });

    expect(Object.keys(editor.schema.marks)).toEqual(expect.arrayContaining(TOOLBAR_REQUIRED_MARKS));
    expect(Object.keys(editor.schema.nodes)).toEqual(expect.arrayContaining(TOOLBAR_REQUIRED_NODES));
    editor.destroy();
  });
});
