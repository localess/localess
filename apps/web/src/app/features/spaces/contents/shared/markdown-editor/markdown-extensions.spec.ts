import { Editor } from '@tiptap/core';
import { MarkdownManager } from '@tiptap/markdown';

import { createMarkdownExtensions, hasUnsupportedMarkdown, toMarkdown } from './markdown-extensions';

function roundTrip(markdown: string): string {
  const manager = new MarkdownManager({ extensions: createMarkdownExtensions() });
  return toMarkdown(manager, manager.parse(markdown));
}

/** The document as the browser holds it, which is stricter than a bare `MarkdownManager`: it has a schema. */
function openEditor(markdown: string): Editor {
  const editor = new Editor({ element: document.createElement('div'), extensions: createMarkdownExtensions() });
  editor.commands.setContent(markdown, { contentType: 'markdown', emitUpdate: false });
  return editor;
}

function editorMarkdown(editor: Editor): string {
  return toMarkdown(editor.markdown!, editor.getJSON());
}

describe('markdown extensions', () => {
  /**
   * The regression net for "register wide, expose narrow". A MARKDOWN field stores author-written
   * markdown, and WYSIWYG mode rewrites the whole document through `toMarkdown()` on every edit -
   * so any construct without a registered extension is destroyed, not merely unstyled. Dropping
   * `Image` turns `![alt](src)` into the bare word `alt`; dropping the table nodes turns a table
   * into an empty string. Each case below fails loudly if its extension goes missing.
   */
  describe('survives a parse/serialize round trip', () => {
    const cases: Record<string, string> = {
      heading: '## Hello world',
      marks: 'Some **bold**, *italic*, ~~strike~~ and `inline code`.',
      link: 'A [link](https://example.com) here.',
      bulletList: '- one\n- two',
      nestedBulletList: '- one\n- two\n  - nested',
      orderedList: '1. first\n2. second',
      fencedCodeWithLanguage: '```typescript\nconst answer: number = 42;\n```',
      blockquote: '> quoted text',
      horizontalRule: 'before\n\n---\n\nafter',
      table: '| a | b |\n| --- | --- |\n| 1 | 2 |',
      image: '![alt](https://example.com/x.png)',
      taskList: '- [ ] todo\n- [x] done',
      hardBreak: 'line one  \nline two',
      blockquotedList: '> - a\n> - b',
    };

    for (const [name, markdown] of Object.entries(cases)) {
      it(name, () => {
        // Whitespace is normalized because the serializer is free to pick its own blank-line and
        // indentation style; what must not change is the content and the markup itself.
        const normalize = (value: string) => value.replace(/\s+/g, ' ').trim();

        expect(normalize(roundTrip(markdown))).toBe(normalize(markdown));
      });
    }

    it('keeps the language attribute on a fenced code block, so highlighting survives', () => {
      const manager = new MarkdownManager({ extensions: createMarkdownExtensions() });

      const doc = manager.parse('```typescript\nconst a = 1;\n```');

      expect(doc.content?.[0]).toMatchObject({ type: 'codeBlock', attrs: { language: 'typescript' } });
    });

    // HTML inside a code span is content rather than markup, so it has to come back verbatim
    // instead of being escaped the way a raw HTML block is.
    it('leaves HTML inside a fenced code block untouched', () => {
      const markdown = '```html\n<div class="cb">callout</div>\n```';

      expect(roundTrip(markdown)).toContain('<div class="cb">callout</div>');
    });
  });

  /**
   * Markdown puts an image inside a paragraph, next to text and inside links. TipTap's own setup
   * makes it a block and puts marks on text only, which dropped the link around an image and gave
   * the editor documents its schema does not allow.
   */
  describe('images', () => {
    const cases: Record<string, string> = {
      alone: '![a](/a.png)',
      'between text': 'one ![a](/a.png "T") two',
      'side by side': '![a](/a.png) ![b](/b.png)',
      'between paragraphs': 'one\n\n![a](/a.png)\n\ntwo',
      'after a line break': 'one  \n![a](/a.png)',
      'in a heading': '# ![logo](/a.png) Title',
      'in a list item': '- ![a](/a.png)\n- two',
      'in a quote': '> ![a](/a.png)',
      linked: '[![a](/a.png)](https://example.com)',
      'linked, with text around the link': 'one [![a](/a.png)](/x) two',
      'linked together with text': '[go ![a](/a.png "T") now](/x "Title")',
      'last in a link': '[go ![a](/a.png)](/x)',
      'first in a link': '[![a](/a.png) go](/x)',
      'two links': '[![a](/a.png)](/x) [![b](/b.png)](/y)',
      'linked in a list item': '- [![a](/a.png)](/x)',
    };

    for (const [name, markdown] of Object.entries(cases)) {
      it(`keeps an image: ${name}`, () => {
        const editor = openEditor(markdown);

        expect(() => editor.state.doc.check()).not.toThrow();
        expect(editorMarkdown(editor)).toBe(markdown);
        editor.destroy();
      });
    }

    it('keeps an image: linked in a table cell', () => {
      const editor = openEditor('| a |\n| --- |\n| [![a](/a.png)](/x) |');

      expect(() => editor.state.doc.check()).not.toThrow();
      expect(editorMarkdown(editor)).toContain('| [![a](/a.png)](/x) |');
      editor.destroy();
    });

    it('links and unlinks a selected image, as the toolbar does', () => {
      const editor = openEditor('one ![a](/a.png) two');

      editor.chain().setNodeSelection(5).setLink({ href: '/x' }).run();
      expect(editorMarkdown(editor)).toBe('one [![a](/a.png)](/x) two');

      editor.chain().setNodeSelection(5).unsetLink().run();
      expect(editorMarkdown(editor)).toBe('one ![a](/a.png) two');
      editor.destroy();
    });

    it('writes one mark over text and an image, without stray delimiters', () => {
      const editor = openEditor('one ![a](/a.png)');

      editor.chain().selectAll().toggleBold().run();

      expect(editorMarkdown(editor)).toBe('**one ![a](/a.png)**');
      editor.destroy();
    });

    it('leaves an image out of a code span, which would show its source', () => {
      const editor = openEditor('one ![a](/a.png) two');

      editor.chain().selectAll().toggleCode().run();

      expect(editorMarkdown(editor)).toBe('`one` ![a](/a.png) `two`');
      editor.destroy();
    });
  });

  /**
   * TipTap escapes the inline delimiters in text only. Each of these was read correctly and then
   * written without its escaping, so it turned into something else when the field was opened again.
   */
  describe('escaping', () => {
    const cases: Record<string, string> = {
      'a number that would start a list': '1\\. not a list',
      'a number with a parenthesis': '1\\) not a list',
      'a dash that would start a list': '\\- not a list',
      'a plus that would start a list': '\\+ not a list',
      'a hash that would start a heading': '\\# not a heading',
      'a hash that ends a heading': '# C \\#',
      'dashes that would be a rule': '\\---',
      'equal signs that would make a heading of the line above': 'one\n\\===',
      'dashes that would make a table of the line above': 'a | b\n\\--- | ---',
      'a list marker on a later line': 'one\n\\- two',
      'a list marker inside a list item': '- 1\\. x',
      'a link address with a space': '[x](</a b>)',
      'a link address with an open parenthesis': '[x](</a(b>)',
      'a link address with a backslash': '[x](</a\\\\b>)',
      'an empty link address with a title': '[x](<> "t")',
      'quotes in a link title': '[x](/a "say \\"hi\\"")',
      'an image address with a space': '![x](</a b.png>)',
      'quotes in an image title': '![x](/a.png "say \\"hi\\"")',
      'a bracket in an image text': '![x \\] y](/a.png)',
      'an exclamation mark before a link': 'wow\\![x](/y)',
      'a backtick in code': '``a ` b``',
      'code of backticks only': '``` `` ```',
      'linked code with a backtick': '[``a`b``](/x)',
    };

    for (const [name, markdown] of Object.entries(cases)) {
      it(`keeps ${name}`, () => {
        const editor = openEditor(markdown);

        expect(editorMarkdown(editor)).toBe(markdown);
        // The guard must not send the author to source mode over what the editor itself wrote.
        expect(hasUnsupportedMarkdown(markdown)).toBe(false);
        editor.destroy();
      });
    }

    const cells: Record<string, string> = {
      text: 'x\\|y',
      'bold text': '**x\\|y**',
      code: '`x\\|y`',
      'code with a backtick': '``x`\\|y``',
      'a link address': '[x](/a\\|b)',
      'an image': '![x\\|y](/a.png "a\\|b")',
    };

    for (const [name, cell] of Object.entries(cells)) {
      it(`keeps a pipe in a table cell: ${name}`, () => {
        const editor = openEditor(`| a | b |\n| --- | --- |\n| ${cell} | last |`);

        expect(editorMarkdown(editor)).toContain(`| ${cell} | last |`);
        editor.destroy();
      });
    }

    it('leaves text alone that only resembles markdown', () => {
      for (const markdown of ['-5 degrees', '#tag', '3.5 stars', '2024 was good', '# C#', '[x](/a_(b))', 'a | b', '[x](/q?a=1&b=2)']) {
        expect(roundTrip(markdown)).toBe(markdown);
      }
    });

    it('does not escape a lone dash in a table cell, where no list can start', () => {
      expect(roundTrip('| a |\n| --- |\n| - |')).toContain('| -   |');
    });

    it('keeps the columns of a table aligned around an image', () => {
      const lines = roundTrip('| a |\n| --- |\n| ![x](/a.png) |\n| y |').trim().split('\n');

      expect(new Set(lines.map(line => line.length)).size).toBe(1);
    });
  });

  /** TipTap writes every line break as two spaces and a new line, which is not a line break in each of these places. */
  describe('line breaks', () => {
    const cases: Record<string, string> = {
      'in a paragraph, as two spaces': 'a  \nb',
      'in a heading': '# a<br>b',
      'two in a row': 'a<br><br>b',
      'at the start of a paragraph': '<br>b',
      'at the end of a paragraph': 'a<br>',
      'alone in a paragraph': 'a\n\n<br>\n\nb',
      'before a space': 'a<br> b',
      'between bold text in a heading': '# **a**<br>**b**',
      'in a list item': '- a<br><br>b\n- <br>',
      'in a quote': '> a<br><br>b',
    };

    for (const [name, markdown] of Object.entries(cases)) {
      it(`keeps a line break ${name}`, () => {
        const editor = openEditor(markdown);

        expect(editorMarkdown(editor)).toBe(markdown);
        expect(hasUnsupportedMarkdown(markdown)).toBe(false);
        editor.destroy();
      });
    }

    it('writes the line breaks an author adds, so that they are read back', () => {
      const editor = openEditor('# ab');
      editor.chain().setTextSelection(2).setHardBreak().run();
      expect(editorMarkdown(editor)).toBe('# a<br>b');
      editor.destroy();
    });
  });

  /**
   * Known, accepted normalization: GFM tokenizes a bare URL as a link, so the serializer writes it
   * back in explicit `[url](url)` form. The stored markdown changes but renders identically through
   * any markdown parser, which is why `hasUnsupportedMarkdown` deliberately does not flag it -
   * doing so would disable WYSIWYG mode for most real documents.
   */
  it('normalizes a bare URL to explicit link syntax', () => {
    expect(roundTrip('visit https://example.com now')).toBe('visit [https://example.com](https://example.com) now');
  });

  describe('hasUnsupportedMarkdown', () => {
    // Each `true` case below is paired with proof that the round trip really does corrupt it, so
    // the guard and the serializer's actual behaviour cannot drift apart unnoticed. The assertions
    // deliberately only require that the construct does not survive, not *how* it is lost: in the
    // browser the tags are stripped and their text kept, while a DOM-less environment escapes them
    // to `&lt;div&gt;` instead. Both are data loss, and the guard is what prevents either.
    it('flags a raw HTML block, which the round trip destroys', () => {
      const markdown = '<div class="cb">callout</div>';

      expect(roundTrip(markdown)).not.toContain('<div');
      expect(hasUnsupportedMarkdown(markdown)).toBe(true);
    });

    it('flags inline HTML, which the round trip destroys', () => {
      const markdown = 'text with <sup>sup</sup> tag';

      expect(roundTrip(markdown)).not.toContain('<sup>');
      expect(hasUnsupportedMarkdown(markdown)).toBe(true);
    });

    it('flags a footnote definition, which the round trip mangles', () => {
      const markdown = 'ref[^1]\n\n[^1]: note';

      expect(roundTrip(markdown)).not.toContain('[^1]: note');
      expect(hasUnsupportedMarkdown(markdown)).toBe(true);
    });

    it('does not flag HTML inside a fenced code block', () => {
      expect(hasUnsupportedMarkdown('```html\n<div>callout</div>\n```')).toBe(false);
    });

    it('does not flag HTML inside an inline code span', () => {
      expect(hasUnsupportedMarkdown('use the `<div>` element')).toBe(false);
    });

    it('does not flag an address in angle brackets, which is not a tag', () => {
      expect(hasUnsupportedMarkdown('![x](</a b.png>) and [y](<files/a b.pdf> "t")')).toBe(false);
      expect(hasUnsupportedMarkdown('[y](</a b>) <b>bold</b>')).toBe(true);
    });

    it('does not flag HTML inside a code span with a longer fence', () => {
      expect(hasUnsupportedMarkdown('``a ` <div>``')).toBe(false);
    });

    it('does not flag a line break in a table cell, which has no other way to be written', () => {
      const cells = ['a<br>b', 'a<br/>b', 'a<br />b', '<br>', 'a<br><br>b', '**a**<br>![x](/a.png)'];
      for (const markdown of [
        ...cells.map(cell => `| a | b |\n| --- | :-: |\n| ${cell} | c |`),
        '| a<br>b |\n| --- |\n| c |',
        '> | a |\n> | --- |\n> | b<br>c |',
        '- x\n\n  | a |\n  | --- |\n  | b<br>c |',
      ]) {
        const editor = openEditor(markdown);
        const written = editorMarkdown(editor);

        expect(hasUnsupportedMarkdown(markdown)).toBe(false);
        expect(hasUnsupportedMarkdown(written)).toBe(false);
        expect(written.match(/<br>/g)?.length).toBe(markdown.match(/<br\s*\/?>/g)?.length);
        editor.destroy();
      }
    });

    it('still flags other HTML next to a line break', () => {
      expect(hasUnsupportedMarkdown('| a |\n| --- |\n| <b>b</b><br> |')).toBe(true);
      expect(hasUnsupportedMarkdown('a<br class="x">b')).toBe(true);
    });

    it('flags a line of only a line break with more under it, which is a block of raw HTML', () => {
      for (const markdown of [
        '<br>\n**b**',
        'a\n\n<br/>\n**b**',
        '> <br>\n> **b**',
        '- <br>\n  **b**',
        '- a\n- <br>\n  - **b**',
        '- <br>\n**b**',
      ]) {
        expect(roundTrip(markdown)).not.toContain('**b**');
        expect(hasUnsupportedMarkdown(markdown)).toBe(true);
      }
      for (const markdown of ['a\n\n<br>\n\n**b**', 'a\n<br>\n**b**', '- <br>\n- **b**', '- a\n  - <br>\n- **b**', '1. <br>\n2. **b**']) {
        expect(roundTrip(markdown)).toContain('**b**');
        expect(hasUnsupportedMarkdown(markdown)).toBe(false);
      }
    });

    it('does not flag markdown made only of supported constructs', () => {
      expect(hasUnsupportedMarkdown('# Title\n\n- [x] done\n\n| a |\n| --- |\n| 1 |')).toBe(false);
    });

    it('does not flag empty input', () => {
      expect(hasUnsupportedMarkdown('')).toBe(false);
      expect(hasUnsupportedMarkdown(null)).toBe(false);
      expect(hasUnsupportedMarkdown(undefined)).toBe(false);
    });

    it('does not flag a less-than sign that is not a tag', () => {
      expect(hasUnsupportedMarkdown('1 < 2 and 3 > 2')).toBe(false);
    });
  });

  /** What the toolbar's image and table buttons make has to come back as the same document. */
  describe('images and tables made in the editor', () => {
    /** Runs `edit` in an editor holding `markdown`, and expects its document from the markdown written. */
    function expectKept(markdown: string, edit: (editor: Editor) => void): string {
      const editor = openEditor(markdown);
      edit(editor);
      const written = editorMarkdown(editor);
      const reopened = openEditor(written);
      expect(reopened.getJSON()).toEqual(editor.getJSON());
      expect(hasUnsupportedMarkdown(written)).toBe(false);
      editor.destroy();
      reopened.destroy();
      return written;
    }
    /** Inserts a table with text in its first and its last cell. */
    const fillTable = (editor: Editor, cols = 2) => {
      editor.commands.insertTable({ rows: 2, cols });
      editor.commands.insertContent('first');
      for (let i = 1; i < 2 * cols; i++) editor.commands.goToNextCell();
      editor.commands.insertContent('last');
    };

    it('a table, alone and after text', () => {
      expect(expectKept('', editor => fillTable(editor)).trim()).toBe('| first |      |\n| ----- | ---- |\n|       | last |');
      expectKept('text', editor => {
        editor.commands.focus('end');
        fillTable(editor);
      });
    });

    it('a table in a list item and in a quote', () => {
      for (const markdown of ['- one\n- two', '1. one', '> quoted']) {
        expectKept(markdown, editor => {
          editor.commands.focus('end');
          fillTable(editor);
        });
      }
    });

    it('a table with an aligned column, new rows and columns', () => {
      const written = expectKept('', editor => {
        fillTable(editor);
        editor.commands.setColumnAlign('right');
        editor.commands.addRowAfter();
        editor.commands.addColumnBefore();
      });

      expect(written).toContain('-:');
    });

    it('a header row on top, whatever is deleted or pasted', () => {
      expectKept('| a | b |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |', editor => {
        editor.commands.setTextSelection(4);
        editor.commands.deleteRow();
        expect(editor.getHTML()).toMatch(/<th[^>]*><p>1<\/p>/);
      });
      expectKept('', editor => {
        editor.commands.insertContent('<table><tr><td>1</td></tr><tr><th>2</th></tr></table>');
        expect(editor.getHTML()).toMatch(/<th[^>]*><p>1<\/p>.*<td[^>]*><p>2<\/p>/);
      });
    });

    it('no list, heading or code block in a cell, which markdown cannot hold', () => {
      const editor = openEditor('| a |\n| --- |\n| 1 |');
      editor.commands.setTextSelection(4);
      const before = editor.getJSON();

      editor.commands.toggleBulletList();
      editor.commands.toggleHeading({ level: 1 });
      editor.commands.toggleCodeBlock();
      editor.commands.toggleBlockquote();

      expect(editor.getJSON()).toEqual(before);
      editor.destroy();
    });

    it('an image of an asset: next to text, in a heading and in a cell', () => {
      const pick = (editor: Editor) =>
        editor.commands.insertContent({ type: 'image', attrs: { src: 'https://x.com/a1', alt: 'A | team' } });
      expect(
        expectKept('text', editor => {
          editor.commands.focus('end');
          pick(editor);
        }),
      ).toBe('text![A | team](https://x.com/a1)');
      expectKept('# title', editor => {
        editor.commands.focus('end');
        pick(editor);
      });
      expectKept('| a |\n| --- |\n| 1 |', editor => {
        editor.commands.setTextSelection(4);
        pick(editor);
      });
    });
  });

  /**
   * Underline is what makes a shared toolbar possible across both field kinds. TipTap's default
   * `++text++` would render literally in any CommonMark/GFM consumer, so the mark is overridden to
   * emit inline HTML instead.
   */
  describe('underline', () => {
    it('is registered, so the toolbar can match the rich text editor', () => {
      const names = createMarkdownExtensions().map(extension => extension.name);

      expect(names).toContain('underline');
    });

    it('serializes to <u> rather than the non-standard ++text++', () => {
      const manager = new MarkdownManager({ extensions: createMarkdownExtensions() });
      const doc = {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'under', marks: [{ type: 'underline' }] }] }],
      };

      expect(manager.serialize(doc)).toBe('<u>under</u>');
    });

    it('round trips its own output', () => {
      expect(roundTrip('<u>under</u>')).toBe('<u>under</u>');
    });

    // The inherited `++` tokenizer is kept, so fields written before the override still load.
    it('still reads legacy ++text++ content and upgrades it', () => {
      expect(roundTrip('legacy ++under++ text')).toBe('legacy <u>under</u> text');
    });

    it('is not treated as unsupported HTML by the guard', () => {
      expect(hasUnsupportedMarkdown('an <u>underlined</u> word')).toBe(false);
    });

    it('does not let other tags through alongside it', () => {
      expect(hasUnsupportedMarkdown('<u>ok</u> but <div>not</div>')).toBe(true);
    });
  });
});
