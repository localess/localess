import { z } from 'zod';

import { zMultiValue, zPageable, zSearch } from './page.zod.js';
import { TASK_SORT_FIELDS, TaskKind, TaskStatus } from './task.model.js';

// App API requests of tasks.

/** `GET /api/app/spaces/:spaceId/tasks`: newest first unless asked otherwise; `kind` and `status` repeat for several values. */
export const zTaskPageable = zPageable(TASK_SORT_FIELDS, 'createdAt', 'desc').extend({
  search: zSearch,
  kind: zMultiValue(Object.values(TaskKind) as [TaskKind, ...TaskKind[]]).optional(),
  status: zMultiValue(Object.values(TaskStatus) as [TaskStatus, ...TaskStatus[]]).optional(),
});
export type TaskPageable = z.infer<typeof zTaskPageable>;

/** `GET /api/app/spaces/:spaceId/tasks/active`: the kinds a screen cares about, repeated for several; every kind without. */
export const zTaskActiveQuery = z.object({
  kind: zMultiValue(Object.values(TaskKind) as [TaskKind, ...TaskKind[]]).optional(),
});
export type TaskActiveQuery = z.infer<typeof zTaskActiveQuery>;

/**
 * `POST …/tasks/import`: the multipart fields before the `file` part. The only import is one locale's translations as
 * key-value JSON (`translation-json-flat`), with the `locale` its values go into.
 */
export const zTaskImportCreate = z.strictObject({
  kind: z.literal(TaskKind.TRANSLATION_IMPORT),
  type: z.literal('translation-json-flat'),
  locale: z.string().min(1).max(64),
});
export type TaskImportCreate = z.infer<typeof zTaskImportCreate>;
