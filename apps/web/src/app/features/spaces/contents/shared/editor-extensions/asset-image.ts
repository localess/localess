import '@tiptap/extension-image';

/** The picked file an image is made from. */
export interface AssetImageSource {
  id: string;
  alt?: string;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    assetImage: {
      /**
       * Puts an image of the space's asset library at the cursor, in place of a selected image. Both field editors
       * have it, and each stores the image its own way: rich text as a reference to the asset, markdown as its URL.
       */
      setAssetImage: (asset: AssetImageSource) => ReturnType;
    };
  }
}
