import { Schema, SchemaChangeLoss, SchemaField, SchemaLossEffect, SchemaType, SchemaUsageDocuments } from '@localess/shared';
import { schemaFieldKindDescriptions } from '@shared/models/schema.model';

/** One loss: what the website no longer gets, or gets instead, and in which documents. */
export interface LossDialogItem {
  label: string;
  /** Absent when they could not be counted. */
  documents?: SchemaUsageDocuments;
  /** Whether the content goes, an old value `stays` that no longer fits its field, or an old translation `returns`. */
  effect: SchemaLossEffect;
  /** The draft keeps what goes only until the document is saved again: the translations of a field that has none any more. */
  untilSaved?: boolean;
}

/** Asks before a schema is saved that takes content off the website, or changes what it shows (`SchemaLossEffect`). */
export interface LossDialogContext {
  items: LossDialogItem[];
  /** Points at deprecating instead: a field, or an enum's value, goes that never was deprecated. */
  offerDeprecation?: 'field' | 'value';
}

/** `true`: save it anyway. Closed in any other way: don't. */
export type LossDialogResult = true;

/** A root or node schema's fields; none for an enum. */
export const fieldsOf = (schema: Schema | undefined): SchemaField[] =>
  schema && schema.type !== SchemaType.ENUM ? (schema.fields ?? []) : [];

/**
 * A loss in words, by display names: `before` the schema as the editor read it, `after` as it is about to be saved,
 * `schemas` the space's. A name the editor does not know (a colleague's field) is shown as it is.
 */
export function describeLoss(loss: SchemaChangeLoss, before: Schema | undefined, after: Schema, schemas: Schema[]): string {
  const schemaName = (name: string) => schemas.find(it => it.name === name)?.displayName || name;
  if (loss.reason === 'value-removed') {
    const label = before?.type === SchemaType.ENUM ? before.values?.find(it => it.value === loss.value)?.name : undefined;
    return `Deleted or changed option ${label && label !== loss.value ? `${label} (${loss.value})` : loss.value}`;
  }
  const field = fieldsOf(before).find(it => it.name === loss.field)?.displayName || loss.field;
  const next = fieldsOf(after).find(it => it.name === loss.field);
  switch (loss.reason) {
    case 'schema-unlisted':
      return `${schemaName(loss.schema)}, in the field ${field}`;
    case 'kind-changed':
    case 'kind-mismatch':
      return `Field ${field}, changed to ${next ? schemaFieldKindDescriptions[next.kind].name : 'another kind'}`;
    case 'untranslated':
      return `Translations of the field ${field}`;
    case 'translations-restored':
      return `Old translations of the field ${field}`;
    case 'source-changed':
      return `Field ${field}, options that ${next && 'source' in next ? schemaName(next.source) : 'the new enum'} does not have`;
    case 'field-removed':
      return `Deleted or renamed field ${field}`;
  }
}
