import { CONTENT_SLUG_MAX_LENGTH } from '@localess/shared';

export class NameUtils {
  public static sanitize(input: string): string {
    const replace = '';
    return input
      .toLowerCase()
      .replace(/\s+/g, replace)
      .replace(/[^\w\d\s_-]/g, replace);
  }
  /** A slug made from a name, or from a slug typed by hand: never longer than a slug may be. */
  public static slug(input: string): string {
    const slug = input
      .normalize('NFD') // Decompose accented characters
      .replace(/[\u0300-\u036f]/g, '') // Remove diacritics
      .trim()
      .toLowerCase()
      .replace(/\s/g, '-')
      .replace(/[!*'();:@&=+$,/?%#[\]]/g, '') // Reserved
      .replace(/[.~]/g, ''); // no wish
    // A letter or digit first and last: `Tips -` is `tips`, and a cut between two words leaves no dash behind.
    return slug
      .replace(/^[-_]+/, '')
      .slice(0, CONTENT_SLUG_MAX_LENGTH)
      .replace(/[-_]+$/, '');
  }
  public static schemaId(input: string): string {
    return input
      .trim()
      .toLowerCase()
      .split(/[.\-_\s]/g) // split the text into words
      .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
      .join(''); // join the words with a space
  }

  public static random(length: number): string {
    let result = '';
    const characters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    const charactersLength = characters.length;
    let counter = 0;
    while (counter < length) {
      result += characters.charAt(Math.floor(Math.random() * charactersLength));
      counter += 1;
    }
    return result;
  }
}
