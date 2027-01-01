import { ASSET_ALT_MAX_LENGTH, UnsplashPhoto } from '@localess/shared';

/**
 * The alt text of a photo added from Unsplash: its alt description, else its description. One longer than an alt text
 * may be is left out, not cut: a sentence that stops halfway reads as broken.
 */
export function unsplashAlt(photo: Pick<UnsplashPhoto, 'alt_description' | 'description'>): string | undefined {
  return [photo.alt_description, photo.description].find(it => !!it && it.length <= ASSET_ALT_MAX_LENGTH) ?? undefined;
}
