import { Schema, SchemaUsage } from '@localess/shared';

/** A schema that can not be deleted, and what uses it. */
export interface InUseDialogContext {
  schema: Schema;
  usage: SchemaUsage;
}

/** `true`: mark it as deprecated instead. */
export type InUseDialogResult = true;
