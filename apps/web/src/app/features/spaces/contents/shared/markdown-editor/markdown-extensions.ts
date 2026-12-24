import '../editor-extensions/asset-image';

import type { JSONContent } from '@tiptap/core';
import Blockquote from '@tiptap/extension-blockquote';
import Bold from '@tiptap/extension-bold';
import Code from '@tiptap/extension-code';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import Document from '@tiptap/extension-document';
import HardBreak from '@tiptap/extension-hard-break';
import Heading from '@tiptap/extension-heading';
import History from '@tiptap/extension-history';
import HorizontalRule from '@tiptap/extension-horizontal-rule';
import Image, { type ImageOptions } from '@tiptap/extension-image';
import Italic from '@tiptap/extension-italic';
import Link from '@tiptap/extension-link';
import { BulletList, ListItem, OrderedList, TaskItem, TaskList } from '@tiptap/extension-list';
import Paragraph from '@tiptap/extension-paragraph';
import Placeholder from '@tiptap/extension-placeholder';
import Strike from '@tiptap/extension-strike';
import { TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import Text from '@tiptap/extension-text';
import Underline from '@tiptap/extension-underline';
import { Markdown, type MarkdownManager } from '@tiptap/markdown';
import { Plugin } from '@tiptap/pm/state';

import { EditorTable } from '../editor-extensions/editor-table';
import { GapCursor } from '../editor-extensions/gap-cursor';
import { createRichTextLowlight } from '../rich-text-editor/lowlight';
import { codeSpan, escapeHeadingEnd, escapeLineStarts, escapePipes, imageText, linkTarget } from './markdown-escape';

/**
 * Underline that serializes to `<u>text</u>` rather than TipTap's default `++text++`.
 *
 * Markdown has no underline syntax. `++text++` is a Pandoc-style extension that CommonMark and GFM
 * renderers print literally, so a consumer would see the plus signs; inline HTML *is* part of
 * CommonMark and renders as an underline everywhere. `<u>` also parses straight back into this mark
 * - TipTap resolves HTML tags against the registered schema - so the round trip is stable, and the
 * inherited `++` tokenizer still reads anything written before this change.
 *
 * This is what lets the MARKDOWN and RICH_TEXT editors offer the same toolbar. {@link
 * hasUnsupportedMarkdown} allows `<u>` for the same reason.
 */
const HtmlUnderline = Underline.extend({
  renderMarkdown(node, helpers) {
    return `<u>${helpers.renderChildren(node)}</u>`;
  },
});

/**
 * Link that also covers the images inside it, as in `[![logo](/logo.png)](/home)`.
 *
 * TipTap's parser puts a mark on text only, so the link around an image was gone as soon as the
 * document was serialized. An image keeps the marks it already has when an outer mark is applied.
 */
const LinkWithImages = Link.extend({
  parseMarkdown(token, helpers) {
    const attrs = { href: token['href'], title: token['title'] || null };
    const content = helpers
      .parseInline(token.tokens ?? [])
      .map(node => (node.type === 'image' ? { ...node, marks: [{ type: 'link', attrs }] } : node));
    return helpers.applyMark('link', content, attrs);
  },
  renderMarkdown: (node, helpers) => `[${helpers.renderChildren(node)}](${linkTarget(node.attrs?.['href'] ?? '', node.attrs?.['title'])})`,
});

interface MarkdownImageOptions extends ImageOptions {
  /** The public address of an asset, which markdown stores: it has no way to refer to one. */
  assetUrl?: (id: string) => string;
}

/** Image next to text rather than on its own, as in markdown. */
const InlineImage = Image.extend<MarkdownImageOptions>({
  addOptions() {
    return { ...this.parent!(), inline: true, assetUrl: undefined };
  },
  addCommands() {
    return {
      ...this.parent?.(),
      setAssetImage:
        ({ id, alt }) =>
        ({ commands }) => {
          const src = this.options.assetUrl?.(id);
          return !!src && commands.insertContent({ type: this.name, attrs: { src, alt: alt || null } });
        },
    };
  },
  renderMarkdown: node => `![${imageText(node.attrs?.['alt'] ?? '')}](${linkTarget(node.attrs?.['src'] ?? '', node.attrs?.['title'])})`,
});

const EscapedHeading = Heading.extend({
  renderMarkdown: (node, helpers, context) => escapeHeadingEnd(Heading.config.renderMarkdown!(node, helpers, context)),
});

/**
 * Table as markdown has it: the first row is the header and no other one is, whatever was pasted, deleted or added
 * above. Otherwise it would be written with an empty header row on top.
 */
const EscapedTable = EditorTable.extend({
  addProseMirrorPlugins() {
    return [
      ...(this.parent?.() ?? []),
      new Plugin({
        appendTransaction: (transactions, _, state) => {
          if (!transactions.some(transaction => transaction.docChanged)) return null;
          const { tableHeader, tableCell } = state.schema.nodes;
          const tr = state.tr;
          state.doc.descendants((node, pos) => {
            if (node.type.name !== 'table') return true;
            node.forEach((row, rowOffset, rowIndex) => {
              const type = rowIndex === 0 ? tableHeader : tableCell;
              row.forEach((cell, cellOffset) => {
                if (cell.type !== type) tr.setNodeMarkup(pos + 2 + rowOffset + cellOffset, type);
              });
            });
            return false;
          });
          return tr.docChanged ? tr : null;
        },
      }),
    ];
  },
  renderMarkdown: (node, helpers, context) =>
    EditorTable.config.renderMarkdown!(
      node,
      { ...helpers, renderChildren: (nodes, separator) => escapePipes(helpers.renderChildren(nodes, separator)) },
      context,
    ),
});

/** A cell holds text only, as in markdown: a list, heading or code block in it would be written as plain text. */
const TextCell = TableCell.extend({ content: 'paragraph+' });
const TextHeader = TableHeader.extend({ content: 'paragraph+' });

/**
 * Paragraph that keeps an image that is alone in it, which TipTap lifts out to stand as a block, and
 * whose text stays a paragraph when it starts like a list or a heading. In a table cell nothing else
 * can start, so the text there is left as it is.
 */
const EditorParagraph = Paragraph.extend({
  parseMarkdown(token, helpers) {
    const tokens = token.tokens ?? [];
    if (tokens.length === 1 && tokens[0].type === 'image') {
      return helpers.createNode('paragraph', undefined, helpers.parseInline(tokens));
    }
    return Paragraph.config.parseMarkdown!(token, helpers);
  },
  renderMarkdown: (node, helpers, context) => {
    const markdown = Paragraph.config.renderMarkdown!(node, helpers, context);
    return context.parentType === 'table' ? markdown : escapeLineStarts(markdown);
  },
});

/**
 * Extensions for the WYSIWYG mode of the markdown editor.
 *
 * The rule here is **register wide, expose narrow**: a MARKDOWN field stores whatever markdown an
 * author typed, and TipTap can only represent constructs it has an extension for. Anything else is
 * dropped the moment the document is serialized back - a table silently
 * becomes an empty string, an image collapses to its alt text. So every construct that may already
 * exist in stored markdown has to be registered even when no toolbar button can create it
 * (task lists are the case in point).
 *
 * Images are inline, as in markdown: a paragraph, heading or table cell holds them next to text, and
 * a link goes around them. Serialize the document with {@link toMarkdown}, not `getMarkdown()`.
 *
 * Underline is included via {@link HtmlUnderline}, which replaces TipTap's non-standard `++text++`
 * output with `<u>text</u>` so the MARKDOWN editor can offer the same toolbar as the RICH_TEXT one.
 *
 * Constructs that survive a parse/serialize round trip with this set are asserted in the spec; the
 * ones that cannot are listed in {@link hasUnsupportedMarkdown}.
 *
 * @param options.assetUrl the public address of an asset, for the toolbar's image button
 */
export function createMarkdownExtensions(options: { placeholder?: string; assetUrl?: (id: string) => string } = {}) {
  return [
    Markdown,
    Document,
    Text,
    EditorParagraph,
    EscapedHeading.configure({ levels: [1, 2, 3, 4, 5, 6] }),
    Bold,
    Italic,
    Strike,
    HtmlUnderline,
    Code,
    CodeBlockLowlight.configure({ lowlight: createRichTextLowlight() }),
    LinkWithImages.configure({ openOnClick: false, autolink: true }),
    ListItem,
    OrderedList,
    BulletList,
    TaskList,
    TaskItem,
    Blockquote,
    HorizontalRule,
    HardBreak,
    InlineImage.configure({ assetUrl: options.assetUrl }),
    EscapedTable,
    TableRow,
    TextCell,
    TextHeader,
    GapCursor,
    Placeholder.configure({ placeholder: options.placeholder ?? '' }),
    History,
  ];
}

/**
 * Stands for a finished piece of markdown while the text around it is serialized. Made of private-use
 * characters, which no author types, and as long as that piece, so table columns stay aligned.
 */
const placeholder = (index: number, length: number) => `\uE000${index}\uE001`.padEnd(length, '\uE001');
const PLACEHOLDER = /\uE000(\d+)\uE001+/g;

const hasMark = (node: JSONContent | undefined, type: string) => !!node?.marks?.some(mark => mark.type === type);

/**
 * Whether a line break has to be written as `<br>`. Two spaces and a new line end a heading, are dropped
 * at the start and the end of a paragraph, and split it when they leave an empty line.
 */
function needsLineBreakTag(siblings: JSONContent[], index: number, parent: JSONContent): boolean {
  const previous = siblings[index - 1];
  const next = siblings[index + 1];
  return (
    parent.type === 'heading' ||
    !previous ||
    !next ||
    previous.type === 'hardBreak' ||
    next.type === 'hardBreak' ||
    (next.type === 'text' && /^\s/.test(next.text ?? ''))
  );
}

/**
 * The markdown of a document of {@link createMarkdownExtensions}, for use instead of `getMarkdown()`.
 *
 * Four things TipTap cannot write are serialized on their own, as a piece of text with the same
 * marks, and put in after:
 *
 * - An image. TipTap closes every mark before it and opens it again after it, even when nothing
 *   follows, so a linked or bold image would leave a stray `[` or `**` behind. A `code` mark is left
 *   out: the image inside it would show as its source.
 * - Code with a backtick in it, which needs a longer fence.
 * - A `!` right before a link, which would turn the link into an image.
 * - A line break where two spaces and a new line are not one: see {@link needsLineBreakTag}.
 */
export function toMarkdown(manager: MarkdownManager, doc: JSONContent): string {
  const pieces: string[] = [];
  const hold = (markdown: string, node: JSONContent, inTable: boolean): JSONContent => {
    const piece = inTable ? escapePipes(markdown) : markdown;
    pieces.push(piece);
    return {
      type: 'text',
      text: placeholder(pieces.length - 1, piece.length),
      marks: node.marks?.filter(mark => mark.type !== 'code'),
    };
  };
  const prepare = (node: JSONContent, siblings: JSONContent[], index: number, parent: JSONContent, inTable: boolean): JSONContent[] => {
    const next = siblings[index + 1];
    if (node.type === 'image') return [hold(manager.serialize({ type: 'image', attrs: node.attrs }), node, inTable)];
    if (node.type === 'hardBreak' && !inTable && needsLineBreakTag(siblings, index, parent)) return [hold('<br>', {}, inTable)];
    if (node.type === 'text') {
      const text = node.text ?? '';
      if (hasMark(node, 'code')) return [text.includes('`') ? hold(codeSpan(text), node, inTable) : node];
      if (text.endsWith('!') && hasMark(next, 'link') && !hasMark(node, 'link')) {
        const before = text.slice(0, -1);
        return [...(before ? [{ ...node, text: before }] : []), hold('\\!', node, inTable)];
      }
      return [node];
    }
    const content = node.content;
    if (!content) return [node];
    const childInTable = inTable || node.type === 'table';
    return [{ ...node, content: content.flatMap((child, index) => prepare(child, content, index, node, childInTable)) }];
  };
  const [prepared] = prepare(doc, [doc], 0, doc, false);
  return manager.serialize(prepared).replace(PLACEHOLDER, (text, index) => pieces[Number(index)] ?? text);
}

/** Fenced (``` / ~~~) and inline code spans, where HTML is just text and round trips untouched. */
const CODE_SPANS = /```[\s\S]*?```|~~~[\s\S]*?~~~|(?<!`)(`+)(?!`)[^\n]*?(?<!`)\1(?!`)/g;
/** A link or image address in angle brackets, as in `![x](</a b.png>)`: not a tag. */
const BRACKETED_ADDRESS = /\]\(<(?:\\.|[^<>\\\n])*>/g;
/** An HTML open or close tag. */
const HTML_TAG = /<\/?[a-zA-Z][^>]*>/;
/** `<u>` is written by the editor itself ({@link HtmlUnderline}) and parses back into a mark. */
const UNDERLINE_TAG = /<\/?u\s*>/gi;
/** Written by {@link toMarkdown} and in table cells, and read back as a line break. */
const LINE_BREAK_TAG = /<br\s*\/?>/gi;
/**
 * Lines of nothing but `<br>` that start a block, with more under them. Markdown reads that as raw HTML
 * up to the next empty line, so formatting in it would come back as plain characters.
 */
const LINE_BREAK_BLOCK = /(?<![^\s>].*\n)^[ \t>]*(?:<br\s*\/?>[ \t]*)+\n[ \t>]*[^\s>]/im;
/** The same in a list item: only a next item of the same or an outer list is not part of it. */
const LINE_BREAK_ITEM =
  /^([ \t>]*)(?:[-*+]|\d{1,9}[.)])[ \t]+(?:<br\s*\/?>[ \t]*)+\n(?:\1[ \t]+\S|(?![ \t>]*(?:[-*+]|\d{1,9}[.)])[ \t])[ \t>]*[^\s>])/im;
/** A GFM footnote definition, e.g. `[^1]: the note`. */
const FOOTNOTE_DEFINITION = /^\s*\[\^[^\]]+]:/m;

/**
 * Whether `markdown` contains constructs the WYSIWYG mode would destroy.
 *
 * Raw HTML is escaped on the way back out (`<div>` becomes `&lt;div&gt;`) and GFM footnotes are
 * mangled (`[^1]: note` becomes `[^1](note)`), so a document containing either must not be opened
 * in WYSIWYG mode - the editor disables the toggle instead.
 *
 * Two kinds of things are stripped before scanning: code spans, because HTML inside a code block is
 * content rather than markup and round trips intact, and what the editor writes itself and reads
 * straight back: `<u>` and `<br>` tags and addresses in angle brackets. Erring towards `true` is the safe direction: a false positive only costs the
 * author the WYSIWYG toggle, while a false negative costs them their content.
 */
export function hasUnsupportedMarkdown(markdown: string | null | undefined): boolean {
  if (!markdown) return false;
  const withoutCode = markdown.replace(CODE_SPANS, '');
  if (LINE_BREAK_BLOCK.test(withoutCode) || LINE_BREAK_ITEM.test(withoutCode)) return true;
  const scannable = withoutCode.replace(BRACKETED_ADDRESS, '').replace(UNDERLINE_TAG, '').replace(LINE_BREAK_TAG, '');
  return HTML_TAG.test(scannable) || FOOTNOTE_DEFINITION.test(scannable);
}
