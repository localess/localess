import { z } from 'zod';

import { ITEM_NAME_MAX_LENGTH } from './item-name.model.js';
import { SHORT_NAME_MAX_LENGTH, SHORT_NAME_MIN_LENGTH } from './short-name.model.js';
import { PREVIEW_URL_MAX_LENGTH } from './space.model.js';
import { DESCRIPTION_MAX_LENGTH, LABEL_MAX_LENGTH, LABEL_MIN_LENGTH } from './text-limit.model.js';

// The WHATWG URL parser, a global in browsers and Node; this package compiles without DOM or Node types.
declare const URL: new (url: string) => { protocol: string };

/**
 * A boolean sent as text (a query parameter, an environment variable): exactly `true` or `false`, lowercase; anything
 * else is refused. Not `z.coerce.boolean()`, which reads `"false"` as `true` (any non-empty string is).
 */
export const zBoolean = z.stringbool({ truthy: ['true'], falsy: ['false'], case: 'sensitive' });

/** The name of a space, an environment, an API token or a webhook, spaces around removed. */
export const zShortName = z.string().trim().min(SHORT_NAME_MIN_LENGTH).max(SHORT_NAME_MAX_LENGTH);

/** The name of a document, an asset or a folder of either, spaces around removed. */
export const zItemName = z.string().trim().min(1).max(ITEM_NAME_MAX_LENGTH);

/** A label of a schema or a translation; the schema imports alone also take one with spaces (`schemaBaseSchema`). */
export const zLabel = z.string().min(LABEL_MIN_LENGTH).max(LABEL_MAX_LENGTH).regex(/^\S+$/, 'Labels have no spaces');

/** The description of a schema, a schema's field or a translation. */
export const zDescription = z.string().max(DESCRIPTION_MAX_LENGTH);

/**
 * A visual-editor preview URL: absolute http(s) once its `{placeholders}` are filled in. Loaded into a
 * trusted iframe, so `javascript:`/`data:` must never get in — zod's `.url()` alone accepts both.
 */
export const zPreviewUrl = z
  .string()
  .trim()
  .max(PREVIEW_URL_MAX_LENGTH)
  .refine(value => {
    try {
      const url = new URL(value.replace(/\{[^{}]*\}/g, 'x'));
      return url.protocol === 'https:' || url.protocol === 'http:';
    } catch {
      return false;
    }
  }, 'Preview URLs must be absolute http(s) URLs');
