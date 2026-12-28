import type { ContentData, ContentResolved } from '@localess/shared';

import { BlockAction } from '../shared/block-actions';

export interface SchemaPathItem {
  contentId: string;
  fieldName: string;
  schemaName: string;
}

// Events

// Event emitted from Application to Visual Editor
export type EventToEditorType = 'ping' | 'unload' | 'blocks' | 'selectSchema' | 'hoverSchema' | 'leaveSchema' | 'blockAction';
export type EventToEditor =
  // `protocol`, `sdk` and `scriptOrigin` are absent when the page runs an older sync script.
  | { owner: 'LOCALESS'; type: 'ping'; protocol?: number; sdk?: string; scriptOrigin?: string }
  // The page's top-level block ids (`data-ll-id` not nested in another block).
  | { owner: 'LOCALESS'; type: 'blocks'; ids: string[] }
  // Sent on pagehide: the connected page is reloading or navigating away.
  | { owner: 'LOCALESS'; type: 'unload' }
  // A click in the toolbar the page shows on the selected block.
  | { owner: 'LOCALESS'; type: 'blockAction'; id: string; action: BlockAction }
  | {
      owner: 'LOCALESS';
      type: 'selectSchema' | 'hoverSchema' | 'leaveSchema';
      id: string;
      schema: string;
      field?: string;
    };

// Event emitted from Visual Editor to Application
export type EventToAppType = 'save' | 'publish' | 'unpublish' | 'pong' | 'input' | 'change' | 'enterSchema' | 'hoverSchema' | 'leaveSchema';
export type EventToApp =
  | { type: 'pong' | 'leaveSchema' }
  // documentId is the edited document's id, so a page rendering several documents updates only this one.
  | { type: 'save' | 'publish' | 'unpublish'; documentId: string }
  | LiveEditEvent
  // readOnly: the user can't change the document, so the page shows no toolbar on the selected block.
  | { type: 'enterSchema'; id: string; schema: string; field?: string; root?: boolean; readOnly?: boolean }
  | { type: 'hoverSchema'; id: string; schema: string; field?: string };

/**
 * An edit of the document, for the page to show. `links`, `references` and `assets` are what `data` points to, by id, as
 * the API resolves them for a draft; left out when they could not be read, so the page keeps those it has.
 */
export type LiveEditEvent = { type: 'input' | 'change'; documentId: string; data: ContentData } & Partial<ContentResolved>;
