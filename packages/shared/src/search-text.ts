/** Letters that carry their mark in the letter itself (`normalize('NFD')` leaves them whole), and ё, read as е in search. */
const LETTERS: Record<string, string> = { ł: 'l', ø: 'o', đ: 'd', ħ: 'h', ı: 'i', ß: 'ss', æ: 'ae', œ: 'oe', ё: 'е', '‘': "'", '’': "'" };

/**
 * Text the way a search compares it: lower case, without diacritics, so `maori` finds `Māori`, `bokmal` finds
 * `Norwegian Bokmål` and `lodz` finds `Łódź`. Typing the accent still finds the name. Curly apostrophes count as
 * straight ones, `ё` as `е`.
 *
 * Only accents on Latin and Greek letters go: in other scripts a mark makes another letter (Russian `й`, Japanese `が`,
 * Hindi vowel signs), and those stay as typed.
 *
 * The browser filters with it, and `locales.search_name` holds it for every locale name (a test keeps the two equal).
 * Changing it changes what that column must hold: a migration then rewrites the column.
 */
export function searchText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/([\p{Script=Latin}\p{Script=Greek}])\p{M}+/gu, '$1')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[łøđħıßæœё‘’]/g, it => LETTERS[it]);
}
