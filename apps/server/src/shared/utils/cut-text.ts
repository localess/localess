const characters = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/**
 * `text`, shortened to `max` (as `length` counts) when it is longer: between two characters as people see them, never
 * inside an emoji or an accented letter, and without a space at the new end.
 */
export function cutText(text: string, max: number): string {
  if (text.length <= max) return text;
  let end = 0;
  for (const { index, segment } of characters.segment(text)) {
    if (index + segment.length > max) break;
    end = index + segment.length;
  }
  // One "character" longer than the limit (a letter under hundreds of accents): cut inside it, but not in a surrogate pair.
  return text.slice(0, end).trimEnd() || text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '');
}
