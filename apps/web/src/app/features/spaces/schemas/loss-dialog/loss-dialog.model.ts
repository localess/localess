import { Schema, SchemaField, SchemaFieldLoss, SchemaUsageDocuments } from '@localess/shared';
import { schemaFieldKindDescriptions } from '@shared/models/schema.model';

/** One loss: what the website no longer gets, and out of which documents. */
export interface LossDialogItem {
  label: string;
  /** Absent when they could not be counted. */
  documents?: SchemaUsageDocuments;
}

/** Asks before a schema is saved whose new fields take content off the website. */
export interface LossDialogContext {
  items: LossDialogItem[];
  /** Whether to point at deprecating instead: a field goes that never was deprecated. */
  offerDeprecation?: boolean;
}

/** `true`: save it anyway. Closed in any other way: don't. */
export type LossDialogResult = true;

/**
 * A loss in words, by display names: `before` the schema's fields as the editor read them, `after` as they are about to be
 * saved. A name the editor does not know (a colleague's field) is shown as it is.
 */
export function describeLoss(loss: SchemaFieldLoss, before: SchemaField[], after: SchemaField[], schemas: Schema[]): string {
  const field = before.find(it => it.name === loss.field)?.displayName || loss.field;
  switch (loss.reason) {
    case 'schema-unlisted':
      return `${schemas.find(it => it.name === loss.schema)?.displayName || loss.schema}, in the field ${field}`;
    case 'kind-changed': {
      const kind = after.find(it => it.name === loss.field)?.kind;
      return `Field ${field}, changed to ${kind ? schemaFieldKindDescriptions[kind].name : 'another kind'}`;
    }
    case 'field-removed':
      return `Deleted or renamed field ${field}`;
  }
}
