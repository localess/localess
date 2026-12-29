/** What a job reports back, written onto the task row by the worker. Everything else it has to say goes to its logs. */
export interface TaskOutcome {
  status: 'finished' | 'error';
}

/** One reason an import was refused: where in the file (a key), and why. A WARN line of its logs. */
export interface TaskProblem {
  path: string;
  message: string;
}

/** What an import or a translate did, as one INFO line of its logs. */
export interface TaskCounts {
  created: number;
  updated: number;
  unchanged: number;
  skipped: number;
}

/** A key-value JSON import is read whole: at most this much, refused at upload. */
export const MAX_LOCALE_FILE_BYTES = 50 * 1024 * 1024;

/** Problem lines a task writes in its logs; its summary gives the total. */
export const MAX_PROBLEM_LINES = 100;

/** "1,200". */
export const formatCount = (value: number): string => value.toLocaleString('en-US');

/** "12 created · 40 updated · 1,200 unchanged · 3 skipped". */
export function formatCounts(counts: TaskCounts): string {
  return `${formatCount(counts.created)} created · ${formatCount(counts.updated)} updated · ${formatCount(counts.unchanged)} unchanged · ${formatCount(counts.skipped)} skipped`;
}

/** Where a task's file is stored: under its folder, by its (sanitised) name. */
export const taskFileKey = (task: { spaceId: string; id: string }, name: string): string =>
  `spaces/${task.spaceId}/tasks/${task.id}/${name}`;
/** Everything stored for a task, dropped with it. */
export const taskFilesPrefix = (spaceId: string, id: string): string => `spaces/${spaceId}/tasks/${id}/`;
