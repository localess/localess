/** A name in curly braces, up to the comma of a format or a plural: `{amount}`, `{count, plural, …}`, `{{- name}}`, `{0}`. */
const NAME = /^\s*([\p{L}\p{N}_$][\p{L}\p{N}_$.-]*)\s*(?:,|$)/u;

/**
 * The values a text has room for, each once, as the website's library fills them in: `{name}` (ICU: next-intl, Vue I18n) or
 * `{{name}}` (i18next, ngx-translate, Transloco). Only what is a name counts, and nothing inside such braces: the texts
 * of a plural are texts.
 */
export function readPlaceholders(text: string): string[] {
  // Where each brace closes, read once: a text of opening braces only must not be searched again for every one.
  const closes = new Map<number, number>();
  const open: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{') open.push(i);
    else if (text[i] === '}' && open.length) closes.set(open.pop()!, i);
  }
  const found = new Set<string>();
  for (let i = text.indexOf('{'); i !== -1; ) {
    const end = closes.get(i);
    let next = i + 1;
    if (end !== undefined) {
      const double = closes.get(i + 1) === end - 1;
      const name = NAME.exec(double ? text.slice(i + 2, end - 1).replace(/^\s*-/, '') : text.slice(i + 1, end))?.[1];
      if (name) {
        found.add(double ? `{{${name}}}` : `{${name}}`);
        next = end + 1;
      }
    }
    i = text.indexOf('{', next);
  }
  return [...found];
}

/** How the placeholders of a text differ from those of the text it translates. */
export interface PlaceholderDifference {
  /** In the original only. */
  missing: string[];
  /** Not in the original. */
  unknown: string[];
}

/** A key whose text has other placeholders than the text it translates. */
export interface TranslationPlaceholderDifference extends PlaceholderDifference {
  key: string;
}

/** Undefined when both texts have the same placeholders, in any order and number. */
export function comparePlaceholders(original: string, text: string): PlaceholderDifference | undefined {
  const [expected, actual] = [readPlaceholders(original), readPlaceholders(text)];
  const missing = expected.filter(it => !actual.includes(it));
  const unknown = actual.filter(it => !expected.includes(it));
  return missing.length || unknown.length ? { missing, unknown } : undefined;
}
