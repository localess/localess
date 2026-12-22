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
import Image from '@tiptap/extension-image';
import Italic from '@tiptap/extension-italic';
import Link from '@tiptap/extension-link';
import { BulletList, ListItem, OrderedList, TaskItem, TaskList } from '@tiptap/extension-list';
import Paragraph from '@tiptap/extension-paragraph';
import Placeholder from '@tiptap/extension-placeholder';
import Strike from '@tiptap/extension-strike';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import Text from '@tiptap/extension-text';
import Underline from '@tiptap/extension-underline';
import { Markdown, type MarkdownManager } from '@tiptap/markdown';

import { createRichTextLowlight } from '../rich-text-editor/lowlight';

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
});

/** Paragraph that keeps an image that is alone in it, which TipTap lifts out to stand as a block. */
const ParagraphWithImage = Paragraph.extend({
  parseMarkdown(token, helpers) {
    const tokens = token.tokens ?? [];
    if (tokens.length === 1 && tokens[0].type === 'image') {
      return helpers.createNode('paragraph', undefined, helpers.parseInline(tokens));
    }
    return Paragraph.config.parseMarkdown!(token, helpers);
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
 * ({@link Image} and the table nodes are the cases in point).
 *
 * Images are inline, as in markdown: a paragraph, heading or table cell holds them next to text, and
 * a link goes around them. Serialize the document with {@link toMarkdown}, not `getMarkdown()`.
 *
 * Underline is included via {@link HtmlUnderline}, which replaces TipTap's non-standard `++text++`
 * output with `<u>text</u>` so the MARKDOWN editor can offer the same toolbar as the RICH_TEXT one.
 *
 * Constructs that survive a parse/serialize round trip with this set are asserted in the spec; the
 * ones that cannot are listed in {@link hasUnsupportedMarkdown}.
 */
export function createMarkdownExtensions(options: { placeholder?: string } = {}) {
  return [
    Markdown,
    Document,
    Text,
    ParagraphWithImage,
    Heading.configure({ levels: [1, 2, 3, 4, 5, 6] }),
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
    Image.configure({ inline: true }),
    Table,
    TableRow,
    TableCell,
    TableHeader,
    Placeholder.configure({ placeholder: options.placeholder ?? '' }),
    History,
  ];
}

/** Stands for the image of that index while the text around it is serialized: private-use characters, which no author types. */
const imagePlaceholder = (index: number) => `\uE000${index}\uE001`;
const IMAGE_PLACEHOLDER = /\uE000(\d+)\uE001/g;

/**
 * The markdown of a document of {@link createMarkdownExtensions}, for use instead of `getMarkdown()`.
 *
 * TipTap closes every mark before an image and opens it again after it, even when nothing follows,
 * so a linked or bold image would leave a stray `[` or `**` behind. Here each image is serialized as
 * a piece of text with the same marks, so one link stays one link, and its markdown is put in after.
 * A `code` mark is left out: the image inside it would show as its source.
 */
export function toMarkdown(manager: MarkdownManager, doc: JSONContent): string {
  const images: string[] = [];
  const withoutImages = (node: JSONContent): JSONContent => {
    if (node.type === 'image') {
      images.push(manager.serialize({ type: 'image', attrs: node.attrs }));
      return { type: 'text', text: imagePlaceholder(images.length - 1), marks: node.marks?.filter(mark => mark.type !== 'code') };
    }
    return node.content ? { ...node, content: node.content.map(withoutImages) } : node;
  };
  return manager.serialize(withoutImages(doc)).replace(IMAGE_PLACEHOLDER, (text, index) => images[Number(index)] ?? text);
}

/** Fenced (``` / ~~~) and inline code spans, where HTML is just text and round trips untouched. */
const CODE_SPANS = /```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`/g;
/** An HTML open or close tag. */
const HTML_TAG = /<\/?[a-zA-Z][^>]*>/;
/** `<u>` is written by the editor itself ({@link HtmlUnderline}) and parses back into a mark. */
const UNDERLINE_TAG = /<\/?u\s*>/gi;
/** A GFM footnote definition, e.g. `[^1]: the note`. */
const FOOTNOTE_DEFINITION = /^\s*\[\^[^\]]+]:/m;

/**
 * Whether `markdown` contains constructs the WYSIWYG mode would destroy.
 *
 * Raw HTML is escaped on the way back out (`<div>` becomes `&lt;div&gt;`) and GFM footnotes are
 * mangled (`[^1]: note` becomes `[^1](note)`), so a document containing either must not be opened
 * in WYSIWYG mode - the editor disables the toggle instead.
 *
 * Two things are stripped before scanning: code spans, because HTML inside a code block is content
 * rather than markup and round trips intact, and `<u>` tags, which the editor writes itself and
 * reads straight back. Erring towards `true` is the safe direction: a false positive only costs the
 * author the WYSIWYG toggle, while a false negative costs them their content.
 */
export function hasUnsupportedMarkdown(markdown: string | null | undefined): boolean {
  if (!markdown) return false;
  const scannable = markdown.replace(CODE_SPANS, '').replace(UNDERLINE_TAG, '');
  return HTML_TAG.test(scannable) || FOOTNOTE_DEFINITION.test(scannable);
}
