import { SchemaUsage } from '@localess/shared';

/** Edits a schema's name (shown as its ID), not the row id. */
export interface EditIdDialogContext {
  name: string;
  reservedNames: string[];
  /** What uses the schema (a schema in use can not be renamed); absent when it could not be read. */
  usage?: SchemaUsage;
  /** A schema in use that is not deprecated yet can be, instead of renaming it. */
  deprecated?: boolean;
}

/** The new name, or to mark the schema as deprecated instead. */
export type EditIdDialogResult = { name: string } | { deprecate: true };
