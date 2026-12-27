import { Editor, generateHTML, generateJSON, JSONContent } from '@tiptap/core';

import { createRichTextExtensions } from './rich-text-extensions';

function roundTrip(json: JSONContent): JSONContent {
  const extensions = createRichTextExtensions();
  return generateJSON(generateHTML(json, extensions), extensions);
}

function paragraph(content: JSONContent[]): JSONContent {
  return { type: 'doc', content: [{ type: 'paragraph', content }] };
}

function image(attrs: Record<string, unknown>): JSONContent {
  return { type: 'image', attrs: { asset: null, src: null, alt: null, title: null, ...attrs } };
}

function cell(type: 'tableCell' | 'tableHeader', text?: string, align: string | null = null): JSONContent {
  return {
    type,
    attrs: { colspan: 1, rowspan: 1, colwidth: null, align },
    content: [{ type: 'paragraph', ...(text ? { content: [{ type: 'text', text }] } : {}) }],
  };
}

const LINK_ATTRS = { href: 'https://example.com', target: '_blank', rel: 'noopener noreferrer nofollow', class: null, title: null };

describe('rich text extensions', () => {
  /**
   * Translating a RICH_TEXT field converts the stored document to HTML, sends it to the provider,
   * and parses the returned HTML back. That only preserves the author's content if HTML is a
   * lossless interchange format for this schema - so each case below asserts the document survives
   * the trip. A node or mark missing from `createRichTextExtensions` does not error here either:
   * it is silently dropped, which is exactly the failure this guards.
   */
  describe('survives a JSON -> HTML -> JSON round trip', () => {
    const cases: Record<string, JSONContent> = {
      text: paragraph([{ type: 'text', text: 'Hello' }]),
      bold: paragraph([{ type: 'text', text: 'Hello', marks: [{ type: 'bold' }] }]),
      italic: paragraph([{ type: 'text', text: 'Hello', marks: [{ type: 'italic' }] }]),
      strike: paragraph([{ type: 'text', text: 'Hello', marks: [{ type: 'strike' }] }]),
      underline: paragraph([{ type: 'text', text: 'Hello', marks: [{ type: 'underline' }] }]),
      inlineCode: paragraph([{ type: 'text', text: 'const a = 1', marks: [{ type: 'code' }] }]),
      mixedMarks: paragraph([
        { type: 'text', text: 'plain ' },
        { type: 'text', text: 'bold', marks: [{ type: 'bold' }] },
        { type: 'text', text: ' and ' },
        { type: 'text', text: 'italic', marks: [{ type: 'italic' }] },
      ]),
      heading: { type: 'doc', content: [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Title' }] }] },
      blockquote: {
        type: 'doc',
        content: [{ type: 'blockquote', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'quoted' }] }] }],
      },
      lineBreak: paragraph([{ type: 'text', text: 'one' }, { type: 'hardBreak' }, { type: 'text', text: 'two' }]),
      assetImage: paragraph([{ type: 'text', text: 'Our team: ' }, image({ asset: { kind: 'asset', uri: 'a1' }, alt: 'A team' })]),
      externalImage: paragraph([image({ src: 'https://example.com/a.png', title: 'A' })]),
      linkedImage: paragraph([{ ...image({ asset: { kind: 'asset', uri: 'a1' } }), marks: [{ type: 'link', attrs: LINK_ATTRS }] }]),
      table: {
        type: 'doc',
        content: [
          {
            type: 'table',
            content: [
              { type: 'tableRow', content: [cell('tableHeader', 'Name'), cell('tableHeader', 'Price', 'right')] },
              { type: 'tableRow', content: [cell('tableCell', 'Tea'), cell('tableCell', '3', 'right')] },
            ],
          },
        ],
      },
      emptyCell: {
        type: 'doc',
        content: [{ type: 'table', content: [{ type: 'tableRow', content: [cell('tableCell')] }] }],
      },
      horizontalRule: { type: 'doc', content: [{ type: 'horizontalRule' }] },
      bulletList: {
        type: 'doc',
        content: [
          {
            type: 'bulletList',
            content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }] }],
          },
        ],
      },
    };

    for (const [name, json] of Object.entries(cases)) {
      it(name, () => {
        expect(roundTrip(json)).toEqual(json);
      });
    }

    // `toMatchObject` rather than `toEqual` for the rest, because parsing fills in attributes the
    // input did not name: Link and CodeBlock render their configured defaults (target, rel, class)
    // into the HTML, and an ordered list picks up TipTap's `type: null` marker attribute. Those are
    // added defaults, not lost content, which is what these assertions are checking for.
    it('keeps an ordered list and its start', () => {
      const json: JSONContent = {
        type: 'doc',
        content: [
          {
            type: 'orderedList',
            attrs: { start: 1 },
            content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'first' }] }] }],
          },
        ],
      };

      expect(roundTrip(json)).toMatchObject({
        content: [{ type: 'orderedList', attrs: { start: 1 }, content: [{ type: 'listItem' }] }],
      });
    });

    it('keeps a link and its href', () => {
      const json = paragraph([{ type: 'text', text: 'site', marks: [{ type: 'link', attrs: { href: 'https://example.com' } }] }]);

      expect(roundTrip(json)).toMatchObject({
        content: [{ content: [{ text: 'site', marks: [{ type: 'link', attrs: { href: 'https://example.com' } }] }] }],
      });
    });

    it('keeps a code block and its language', () => {
      const json: JSONContent = {
        type: 'doc',
        content: [{ type: 'codeBlock', attrs: { language: 'typescript' }, content: [{ type: 'text', text: 'const a = 1;' }] }],
      };

      expect(roundTrip(json)).toMatchObject({
        content: [{ type: 'codeBlock', attrs: { language: 'typescript' }, content: [{ text: 'const a = 1;' }] }],
      });
    });
  });

  it('renders marks as the HTML tags a translation provider passes through untouched', () => {
    const json = paragraph([{ type: 'text', text: 'Hello', marks: [{ type: 'bold' }] }]);

    expect(generateHTML(json, createRichTextExtensions())).toBe('<p><strong>Hello</strong></p>');
  });

  describe('in the editor', () => {
    let editor: Editor;

    beforeEach(() => {
      editor = new Editor({ extensions: createRichTextExtensions({ assetUrl: id => `/assets/${id}` }) });
    });

    afterEach(() => editor.destroy());

    const press = (key: string, init: KeyboardEventInit = {}) =>
      editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));

    it('replaces the selected image with another asset', () => {
      editor.commands.setAssetImage({ id: 'a1', alt: 'One' });
      editor.commands.setNodeSelection(1);
      editor.commands.setAssetImage({ id: 'a2' });

      expect(editor.getJSON()).toMatchObject(paragraph([image({ asset: { kind: 'asset', uri: 'a2' } })]));
      expect(editor.getJSON().content?.[0].content).toHaveLength(1);
    });

    it('keeps the asset of an image copied within the editor, not the address it is shown at', () => {
      editor.commands.setAssetImage({ id: 'a1' });
      const html = editor.getHTML();
      expect(html).toBe('<p><img data-asset="a1" src="/assets/a1"></p>');

      editor.commands.setContent(html);

      expect(editor.getJSON()).toEqual(paragraph([image({ asset: { kind: 'asset', uri: 'a1' } })]));
    });

    it('drops an image pasted as data, which would be stored in the document', () => {
      editor.commands.setContent('<p>a<img src="data:image/png;base64,AAAA"></p>');

      expect(editor.getText()).toBe('a');
      expect(editor.getHTML()).toBe('<p>a</p>');
    });

    it('breaks the line with Shift+Enter', () => {
      editor.commands.setContent('<p>one</p>');
      editor.commands.focus('end');
      press('Enter', { shiftKey: true });

      expect(editor.getHTML()).toBe('<p>one<br></p>');
    });

    it('goes to the next cell with Tab in a table, and indents elsewhere', () => {
      editor.commands.insertTable({ rows: 2, cols: 2 });
      press('Tab');
      editor.commands.insertContent('second');
      expect((editor.getJSON() as JSONContent).content?.[0].content?.[0].content?.[1]).toMatchObject(cell('tableHeader', 'second'));

      editor.commands.setContent('<p>a</p>');
      editor.commands.focus('end');
      press('Tab');
      expect(editor.getText()).toBe('a  ');
    });
  });
});
