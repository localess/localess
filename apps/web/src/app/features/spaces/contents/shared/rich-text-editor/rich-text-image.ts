import '../editor-extensions/asset-image';

import type { ContentAsset } from '@localess/shared';
import Image, { type ImageOptions } from '@tiptap/extension-image';

interface RichTextImageOptions extends ImageOptions {
  /** The address the editor shows an asset at. Without it an asset renders without `src`, as for translation. */
  assetUrl?: (id: string) => string;
}

const ASSET_ATTRIBUTE = 'data-asset';

/**
 * The image of a RICH_TEXT field, next to text.
 *
 * An image of the asset library is stored as a reference, `attrs.asset`, in the shape of an Asset field: the server
 * finds it there for an asset's usage, and an import rewrites it. The address is never stored, only shown. An image
 * pasted from elsewhere has a `src` instead.
 *
 * As HTML, for a translation or the clipboard, the asset is in `data-asset`.
 */
export const RichTextImage = Image.extend<RichTextImageOptions>({
  addOptions() {
    return { ...this.parent!(), inline: true, assetUrl: undefined };
  },

  addAttributes() {
    return {
      asset: {
        default: null,
        parseHTML: (element: HTMLElement) => {
          const uri = element.getAttribute(ASSET_ATTRIBUTE);
          return uri ? { kind: 'asset', uri } : null;
        },
        renderHTML: ({ asset }: { asset?: ContentAsset | null }) =>
          asset?.uri ? { [ASSET_ATTRIBUTE]: asset.uri, src: this.options.assetUrl?.(asset.uri) } : {},
      },
      src: {
        default: null,
        parseHTML: (element: HTMLElement) => (element.hasAttribute(ASSET_ATTRIBUTE) ? null : element.getAttribute('src')),
        renderHTML: ({ asset, src }: { asset?: ContentAsset | null; src?: string | null }) => (asset?.uri ? {} : { src }),
      },
      alt: { default: null },
      title: { default: null },
    };
  },

  parseHTML() {
    return [{ tag: `img[${ASSET_ATTRIBUTE}]` }, ...(this.parent?.() ?? [])];
  },

  addCommands() {
    return {
      ...this.parent?.(),
      setAssetImage:
        ({ id, alt }) =>
        ({ commands }) =>
          commands.insertContent({ type: this.name, attrs: { asset: { kind: 'asset', uri: id }, alt: alt || null } }),
    };
  },
});
