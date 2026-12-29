import { TRANSLATION_VALUE_MAX_LENGTH } from './translation.model.js';

/** The two shapes of a translation file: `{ "nav.home": "Home" }`, or `{ "nav": { "home": "Home" } }`. Keys are stored flat. */
export const TRANSLATION_FILE_FORMATS = ['flat', 'nested'] as const;
export type TranslationFileFormat = (typeof TRANSLATION_FILE_FORMATS)[number];

/** What is wrong with a file or one of its keys; `key` is `''` for the file itself. */
export interface TranslationFileProblem {
  key: string;
  message: string;
}

export interface TranslationFileContent {
  /** The texts by key (`nav.home`), without the empty ones. */
  values: Record<string, string>;
  /** Keys whose text is empty: nothing to import. */
  empty: string[];
  problems: TranslationFileProblem[];
}

/** A key has at most 150 characters, so no real file is nested as deep; it keeps the walk below within the call stack. */
const MAX_DEPTH = 100;

const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function notText(value: unknown): string {
  if (Array.isArray(value)) return 'The value is a list, not a text.';
  if (value === null) return 'The value is null, not a text.';
  return `The value is a ${typeof value}, not a text.`;
}

/**
 * The texts of a parsed JSON file, flat, nested or both: the keys of nested groups are joined with `.`. Everything that is
 * wrong is in `problems`, so all of it can be shown at once. The rule for new keys is not checked here: a key the space
 * already has may break it.
 */
export function readTranslationFile(input: unknown): TranslationFileContent {
  if (!isGroup(input)) return { values: {}, empty: [], problems: [{ key: '', message: 'It is not a JSON file of keys and texts.' }] };
  const values = new Map<string, string>();
  const problems: TranslationFileProblem[] = [];
  const read = (group: Record<string, unknown>, prefix: string, depth: number): void => {
    for (const [name, value] of Object.entries(group)) {
      const key = prefix + name;
      if (isGroup(value)) {
        if (depth < MAX_DEPTH) read(value, `${key}.`, depth + 1);
        else problems.push({ key, message: 'The groups are nested too deep.' });
      } else if (typeof value !== 'string') problems.push({ key, message: notText(value) });
      // JSON itself keeps the last of two equal keys; only `"a.b"` beside `"a": { "b" }` can be told.
      else if (values.has(key)) problems.push({ key, message: 'The key is in the file twice, flat and nested.' });
      // The one name a JSON request can't carry.
      else if (key === '__proto__') problems.push({ key, message: 'Invalid key.' });
      else {
        values.set(key, value);
        if (value.length > TRANSLATION_VALUE_MAX_LENGTH) {
          const count = (it: number) => it.toLocaleString('en-US');
          problems.push({
            key,
            message: `The text has ${count(value.length)} characters; at most ${count(TRANSLATION_VALUE_MAX_LENGTH)}.`,
          });
        }
      }
    }
  };
  read(input, '', 1);
  const entries = [...values];
  return {
    values: Object.fromEntries(entries.filter(([, value]) => value)),
    empty: entries.filter(([, value]) => !value).map(([key]) => key),
    problems,
  };
}

export type NestedTranslations = { [name: string]: string | NestedTranslations };

/**
 * Flat texts as a nested file. A key that is also a group (`button` beside `button.save`) can't have its own text there:
 * it is left out and named in `dropped`.
 */
export function nestTranslations(values: Record<string, string>): { nested: NestedTranslations; dropped: string[] } {
  const groups = new Set<string>();
  for (const key of Object.keys(values)) {
    for (let dot = key.indexOf('.'); dot !== -1; dot = key.indexOf('.', dot + 1)) groups.add(key.slice(0, dot));
  }
  // Maps, not objects: a key may be named like a property every object has (`constructor.title`).
  type Group = Map<string, string | Group>;
  const root: Group = new Map();
  const dropped: string[] = [];
  for (const [key, value] of Object.entries(values)) {
    if (groups.has(key)) {
      dropped.push(key);
      continue;
    }
    const names = key.split('.');
    let group = root;
    for (const name of names.slice(0, -1)) {
      const child = group.get(name);
      if (child instanceof Map) group = child;
      else {
        const created: Group = new Map();
        group.set(name, created);
        group = created;
      }
    }
    group.set(names[names.length - 1], value);
  }
  const toObject = (group: Group): NestedTranslations =>
    Object.fromEntries([...group].map(([name, it]) => [name, it instanceof Map ? toObject(it) : it]));
  return { nested: toObject(root), dropped };
}
