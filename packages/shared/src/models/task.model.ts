import { CONTENT_WRITERS, DEVELOPERS, hasRole, SPACE_ADMINS } from '../roles.js';
import type { Timestamp } from './timestamp.js';
import type { UserRole } from './user.model.js';

export enum TaskKind {
  ASSET_REGEN_METADATA = 'asset_regen_metadata',
  TRANSLATION_IMPORT = 'translation_import',
  TRANSLATION_TRANSLATE = 'translation_translate',
}

/** Who may start, read and delete a task of each kind (the server checks it; the web shows only these kinds). */
export const TASK_KIND_ROLES: Record<TaskKind, readonly UserRole[]> = {
  [TaskKind.ASSET_REGEN_METADATA]: SPACE_ADMINS,
  [TaskKind.TRANSLATION_IMPORT]: DEVELOPERS,
  [TaskKind.TRANSLATION_TRANSLATE]: CONTENT_WRITERS,
};

/** The kinds a role may start (and so read), sorted: the caller's role in the task's space. */
export function taskKindsFor(user: { role?: UserRole | null } | null | undefined): TaskKind[] {
  return Object.values(TaskKind)
    .filter(kind => hasRole(user, TASK_KIND_ROLES[kind]))
    .sort();
}

export enum TaskStatus {
  /** Waiting in the queue: no instance has picked it up yet. */
  QUEUED = 'queued',
  IN_PROGRESS = 'in_progress',
  ERROR = 'error',
  FINISHED = 'finished',
}

/** The field the Tasks page may sort by: newest first by default. Request schemas: `task.zod.ts`. */
export const TASK_SORT_FIELDS = ['createdAt'] as const;
export type TaskSortField = (typeof TASK_SORT_FIELDS)[number];

export enum TaskLogLevel {
  INFO = 'info',
  WARN = 'warn',
  ERROR = 'error',
}

export interface TaskLog {
  id: string;
  level: TaskLogLevel;
  message: string;
  trace?: string;
  createdAt: Timestamp;
}

/** A task's file: the upload of an import. */
export interface TaskFile {
  name: string;
  size: number;
}

/** What a running task is doing: its step (`Reading file`, `Checking`, `Writing`, …) and how far it got. Sent in events. */
export interface TaskProgress {
  step: string;
  done: number;
  /** Absent while unknown (an indeterminate bar). */
  total?: number;
}

/** Who started a task. */
export interface TaskUser {
  id: string;
  email: string;
  displayName?: string;
}

/**
 * A task's input, discriminated by `type` (so the app can switch on it): what a translation import reads, or what a
 * translate-locale task translates. Nested JSON is not supported yet.
 */
export const TASK_PARAMS_TYPES = ['translation-json-flat', 'translation-translate'] as const;
export type TaskParamsType = (typeof TASK_PARAMS_TYPES)[number];

/** A translation import of one locale from a key-value JSON. */
export interface TranslationJsonFlatParams {
  type: 'translation-json-flat';
  locale: string;
}

/** A translate-locale task's input. */
export interface TranslationTranslateParams {
  type: 'translation-translate';
  sourceLocale: string;
  targetLocale: string;
  /** Replace target values that already exist instead of filling only the empty ones. */
  overwrite: boolean;
}

/** A `tasks` row as the App API answers it. */
export interface TaskBase {
  id: string;
  kind: TaskKind;
  status: TaskStatus;
  /** The uploaded file of an import. */
  file?: TaskFile;
  /** Present when the user still exists. */
  createdBy?: TaskUser;
  /** When an instance picked it up (the end of the wait). */
  startedAt?: Timestamp;
  /** When it ended. */
  finishedAt?: Timestamp;
  /**
   * A running task's latest progress: live state, not a column (the worker publishes it in events, every server instance
   * keeps the last one in memory). Only `GET …/tasks/active` answers it.
   */
  progress?: TaskProgress;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface TaskAssetRegenMetadata extends TaskBase {
  kind: TaskKind.ASSET_REGEN_METADATA;
}

export interface TaskTranslationImport extends TaskBase {
  kind: TaskKind.TRANSLATION_IMPORT;
  params: TranslationJsonFlatParams;
}

export interface TaskTranslationTranslate extends TaskBase {
  kind: TaskKind.TRANSLATION_TRANSLATE;
  params: TranslationTranslateParams;
}

export type Task = TaskAssetRegenMetadata | TaskTranslationImport | TaskTranslationTranslate;

/** The input a task of any kind may carry. */
export type TaskParams = TranslationJsonFlatParams | TranslationTranslateParams;
