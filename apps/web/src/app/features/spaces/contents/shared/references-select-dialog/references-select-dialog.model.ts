import { ContentDocument } from '@localess/shared';

export interface ReferencesSelectDialogContext {
  spaceId: string;
  multiple?: boolean;
  /**
   * The field's `path`: the full slug of the folder whose documents (at any depth) the picker offers; it opens there
   * and goes no further up. Absent, the whole space.
   */
  path?: string;
  /** The ids the field already holds: shown checked and disabled, as they can't be added again. */
  picked?: string[];
  /** How many more the field takes (its Max Values); absent, as many as you like. */
  room?: number;
}

export type ReferencesSelectDialogResult = ContentDocument[];
