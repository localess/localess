/*
 * Firebase-era Localess, and the archives it exported, spelled field kinds, asset file types, schema types, content kinds and the `kind`
 * of links, references and assets in upper case (`RICH_TEXT`, `ROOT`, `DOCUMENT`, `LINK`). This install spells them in
 * lower case, without separators (`richtext`, `root`, `document`, `link`): these turn the old spelling into the new one
 * on the way in. A value already in lower case is kept.
 */

type Raw = Record<string, unknown>;

const isObject = (value: unknown): value is Raw => typeof value === 'object' && value !== null && !Array.isArray(value);

/** `RICH_TEXT` → `richtext`, `ROOT` → `root`; anything but a string is kept. */
export function lowerKind(value: unknown): unknown {
  return typeof value === 'string' ? value.toLowerCase().replaceAll('_', '') : value;
}

/** A schema (a Firebase schema doc, or a line of an old archive) with its `type`, its fields' `kind` and asset file types (`fileType`, `fileTypes`) in lower case. */
export function legacySchemaKinds<T>(schema: T): T {
  if (!isObject(schema)) return schema;
  const out: Raw = { ...schema };
  if ('type' in out) out['type'] = lowerKind(out['type']);
  if (Array.isArray(out['fields'])) {
    out['fields'] = out['fields'].map((field: unknown) => (isObject(field) ? legacyFieldKinds(field) : field));
  }
  return out as T;
}

function legacyFieldKinds(field: Raw): Raw {
  const out: Raw = { ...field };
  if ('kind' in out) out['kind'] = lowerKind(out['kind']);
  if ('fileType' in out) out['fileType'] = lowerKind(out['fileType']);
  if (Array.isArray(out['fileTypes'])) out['fileTypes'] = (out['fileTypes'] as unknown[]).map(lowerKind);
  return out;
}

const POINTER_KINDS: Record<string, string> = { LINK: 'link', ASSET: 'asset', REFERENCE: 'reference' };

/**
 * A link, reference or asset value with its `kind` in lower case; a list of them, each. Anything else is kept: a block
 * is not touched, as a field of it may be called `kind`.
 */
export function legacyPointerKind(value: unknown): unknown {
  if (Array.isArray(value)) {
    const items: unknown[] = value;
    return items.some(it => isPointer(it)) ? items.map(it => (isPointer(it) ? lowerPointer(it) : it)) : items;
  }
  return isPointer(value) ? lowerPointer(value) : value;
}

function isPointer(value: unknown): value is Raw {
  return (
    isObject(value) && typeof value['_id'] !== 'string' && typeof value['kind'] === 'string' && Object.hasOwn(POINTER_KINDS, value['kind'])
  );
}

function lowerPointer(value: Raw): Raw {
  return { ...value, kind: POINTER_KINDS[value['kind'] as string] };
}
