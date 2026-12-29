import { isTranslationKey, type TranslationJsonFlatParams, WebhookEvent } from '@localess/shared';
import { zTranslationFlatFile } from '@localess/shared/zod';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';

import { STORAGE_DRIVER, type StorageDriver } from '../../../infra/storage/storage.driver.js';
import type { SpaceWithLocales } from '../../../shared/entities/space.entity.js';
import type { TaskEntity } from '../../../shared/entities/task.entity.js';
import { SpaceLookupRepository } from '../../../shared/repositories/space-lookup.repository.js';
import { WebhookDispatcher } from '../../../shared/services/webhook-dispatcher.service.js';
import { type TranslationLocaleWrite, TranslationTransferRepository } from '../repositories/translation-transfer.repository.js';
import { formatCounts, MAX_PROBLEM_LINES, type TaskCounts, taskFileKey, type TaskOutcome, type TaskProblem } from '../utils/task.utils.js';
import type { TaskProgressReporter } from '../utils/task-progress.js';
import { TaskLogService } from './task-log.service.js';

/** TRANSLATION_IMPORT: one locale's translations from a key-value JSON. */
@Injectable()
export class TranslationTransferService {
  constructor(
    private readonly translationTransferRepository: TranslationTransferRepository,
    private readonly spaceLookupRepository: SpaceLookupRepository,
    @Inject(STORAGE_DRIVER) private readonly storage: StorageDriver,
    private readonly webhookDispatcher: WebhookDispatcher,
    private readonly taskLogService: TaskLogService,
  ) {}

  /**
   * A key-value JSON file (`{ key: value }`, read whole: at most 50 MB, checked at upload) into `task.locale`: existing keys
   * get that locale's value, missing keys are added with it. All or nothing: a new key outside the key rule refuses it.
   */
  async import(task: TaskEntity, progress: TaskProgressReporter): Promise<TaskOutcome> {
    const { spaceId } = task;
    const { locale } = task.params as TranslationJsonFlatParams;
    const key = taskFileKey(task, task.file?.name ?? '');
    await progress.report('Reading file', 0);
    // Held whole: its size was capped at upload.
    const stored = await this.storage.read(key);
    if (!stored) throw new Error(`The stored file ${key} is missing`);
    let raw: unknown;
    try {
      raw = JSON.parse(stored.toString('utf8'));
    } catch {
      return this.fail(task, 'It is not a JSON file of keys and values.');
    }
    if (!(await this.requireSpace(spaceId)).spaceLocales.some(it => it.localeId === locale)) {
      return this.fail(task, `Locale ${locale} is not in the space locales.`);
    }
    const parse = zTranslationFlatFile.safeParse(raw);
    if (!parse.success) {
      const problems = parse.error.issues.map(issue => ({ path: issue.path.map(String).join('.') || '(file)', message: issue.message }));
      return this.refused(task, problems);
    }
    const values = parse.data;
    const total = Object.keys(values).length;
    await progress.report('Checking', 0, total);
    const existing = new Map((await this.translationTransferRepository.findAll(spaceId)).map(row => [row.key, row]));
    const result: TaskCounts = { created: 0, updated: 0, unchanged: 0, skipped: 0 };
    const writes: TranslationLocaleWrite[] = [];
    const problems: TaskProblem[] = [];
    for (const [key, value] of Object.entries(values)) {
      const current = existing.get(key);
      if (!current) {
        if (!isTranslationKey(key)) problems.push({ path: key, message: 'invalid key' });
        writes.push({ op: 'insert', key, value });
        result.created++;
      } else if (current.locales[locale] === value) {
        result.unchanged++;
      } else {
        writes.push({ op: 'update', key, value });
        result.updated++;
      }
    }
    if (problems.length) return this.refused(task, problems);
    await progress.report('Writing', 0, writes.length);
    const written = await this.translationTransferRepository.applyImport(spaceId, locale, writes);
    await progress.report('Writing', writes.length, writes.length);
    await progress.flush();
    return this.imported(task, written, result);
  }

  /** A task that failed for `message`: an ERROR line in its logs (the task itself only says ERROR). */
  private async fail(task: TaskEntity, message: string): Promise<TaskOutcome> {
    await this.taskLogService.log(task, 'error', message);
    return { status: 'error' };
  }

  /**
   * An import refused for the problems its file has, nothing written: a summary ERROR line and the first 100 problems as
   * WARN lines (`path: message`), in one insert.
   */
  private async refused(task: TaskEntity, problems: TaskProblem[]): Promise<TaskOutcome> {
    const count = problems.length;
    const listed = problems.slice(0, MAX_PROBLEM_LINES);
    const summary =
      count > listed.length
        ? `The file has ${count.toLocaleString('en-US')} problems; the first ${listed.length} are listed.`
        : `The file has ${count} problem${count === 1 ? '' : 's'}.`;
    await this.taskLogService.logMany(task, [
      { level: 'error', message: summary },
      ...listed.map(problem => ({ level: 'warn' as const, message: `${problem.path}: ${problem.message}` })),
    ]);
    return { status: 'error' };
  }

  /** Its counts as a log line; `translation.changed` after commit, when the import wrote anything. */
  private async imported(task: TaskEntity, changes: number, counts: TaskCounts): Promise<TaskOutcome> {
    await this.taskLogService.log(task, 'info', formatCounts(counts));
    if (changes) this.webhookDispatcher.dispatch(task.spaceId, WebhookEvent.TRANSLATION_CHANGED);
    return { status: 'finished' };
  }

  /** The space with its locales; a 404 when it is gone. */
  private async requireSpace(spaceId: string): Promise<SpaceWithLocales> {
    const space = await this.spaceLookupRepository.findOne(spaceId);
    if (!space) throw new NotFoundException('Space not found');
    return space;
  }
}
