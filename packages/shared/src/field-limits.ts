import {
  hasOnlyDeprecatedChoices,
  Schema,
  SchemaField,
  SchemaFieldAssets,
  SchemaFieldDateLimits,
  SchemaFieldKind,
  SchemaFieldOptions,
  SchemaFieldReferences,
  SchemaFieldSchemas,
} from './models/schema.model.js';

/** The field kinds that hold a list, all with `minValues` and `maxValues`. */
export type SchemaListField = SchemaFieldOptions | SchemaFieldReferences | SchemaFieldAssets | SchemaFieldSchemas;

/** How many entries a list field takes; absent, as many as you like. */
export interface EntryLimits {
  min?: number;
  max?: number;
}

/**
 * The limits a list field's entries are checked against. A limit of 0 is none. The minimum goes while nothing can be
 * added anew (the field, or all it could be filled with, is deprecated), as `required` does (`isFieldRequired`).
 * `schemas`: all of the space, by name; only OPTIONS and SCHEMAS need them.
 */
export function entryLimits(field: SchemaListField, schemas: ReadonlyMap<string, Schema> = new Map()): EntryLimits {
  const closed = field.deprecated === true || hasOnlyDeprecatedChoices(field, schemas);
  return { min: closed ? undefined : field.minValues || undefined, max: field.maxValues || undefined };
}

/** The limit `count` entries break. An empty list breaks none: `required` is the rule for that. */
export function entryLimitBroken(count: number, { min, max }: EntryLimits): 'min' | 'max' | undefined {
  if (count === 0) return undefined;
  if (min !== undefined && count < min) return 'min';
  return max !== undefined && count > max ? 'max' : undefined;
}

/** A stored date-time may have seconds, a limit has none: 18:00 and 18:00:00 are the same moment. */
const withSeconds = (value: string): string => (/T\d{2}:\d{2}$/.test(value) ? `${value}:00` : value);

/**
 * The limit a DATE or DATETIME value breaks; both limits are allowed values themselves. Values and limits are in the
 * field's own format without a time zone, so they compare as text. Anything but a text, or an empty one, breaks none.
 */
export function dateLimitBroken(value: unknown, { minDate, maxDate }: SchemaFieldDateLimits): 'min' | 'max' | undefined {
  if (typeof value !== 'string' || value === '') return undefined;
  if (minDate && withSeconds(value) < withSeconds(minDate)) return 'min';
  return maxDate && withSeconds(value) > withSeconds(maxDate) ? 'max' : undefined;
}

/** Whether the field holds a list (`SchemaListField`). */
export function isListField(field: SchemaField): field is SchemaListField {
  return (
    field.kind === SchemaFieldKind.OPTIONS ||
    field.kind === SchemaFieldKind.REFERENCES ||
    field.kind === SchemaFieldKind.ASSETS ||
    field.kind === SchemaFieldKind.SCHEMAS
  );
}
