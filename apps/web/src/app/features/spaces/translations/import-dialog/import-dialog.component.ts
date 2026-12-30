import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { NotificationService } from '@core/services/notification.service';
import { TranslationService } from '@core/services/translation.service';
import { apiErrorMessage } from '@core/utils/api-error';
import {
  readTranslationFile,
  REQUEST_MAX_BYTES,
  REQUEST_MAX_VALUES,
  TranslationFileContent,
  TranslationFileProblem,
  TranslationImportCheckResult,
  TranslationImportResult,
} from '@localess/shared';
import { provideIcons } from '@ng-icons/core';
import {
  lucideCircleAlert,
  lucideCircleCheck,
  lucideFileJson,
  lucideTriangleAlert,
  lucideUpload,
  lucideUploadCloud,
} from '@ng-icons/lucide';
import { LocaleIconComponent } from '@shared/components/locale-icon';
import { PlaceholderDifferenceComponent } from '@shared/components/placeholder-difference';
import { FileDragAndDropDirective } from '@shared/directives/file-drag-and-drop.directive';
import { InViewDirective } from '@shared/directives/in-view.directive';
import { FormatFileSizePipe } from '@shared/pipes/digital-store.pipe';
import { BrnDialogRef, injectBrnDialogContext } from '@spartan-ng/brain/dialog';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCheckboxImports } from '@spartan-ng/helm/checkbox';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmIconImports } from '@spartan-ng/helm/icon';
import { HlmSelectImports } from '@spartan-ng/helm/select';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { HlmTabsImports } from '@spartan-ng/helm/tabs';
import { catchError, map, of, startWith, switchMap } from 'rxjs';

import { ImportDialogContext, ImportRow } from './import-dialog.model';

/** Rows shown at first, and added each time the end of the list comes into view. */
export const ROWS_STEP = 100;
/** What the locale and `replace` add to the texts in the request, generously. */
const REQUEST_OVERHEAD_BYTES = 200;
const REQUEST_OVERHEAD_VALUES = 10;

type Tab = 'changed' | 'added' | 'created' | 'unchanged';
type Check = { status: 'running' } | { status: 'failed'; message: string } | ({ status: 'done' } & TranslationImportCheckResult);

const count = (value: number): string => value.toLocaleString('en-US');
const plural = (value: number, one: string, many = `${one}s`): string => `${count(value)} ${value === 1 ? one : many}`;

/** "12 values added, 40 replaced. Publish to make them live." An import writes drafts. */
function describeResult({ added, replaced }: TranslationImportResult): string {
  if (!added && !replaced) return 'nothing to change.';
  const publish = `Publish to make ${added + replaced === 1 ? 'it' : 'them'} live.`;
  if (!added) return `${plural(replaced, 'value')} replaced. ${publish}`;
  return `${plural(added, 'value')} added${replaced ? `, ${count(replaced)} replaced` : ''}. ${publish}`;
}

/**
 * Translations Import: one JSON file, flat or nested, into one locale. The file is read here and compared with the space
 * as soon as it and the locale are chosen, so what it would change, or what is wrong with it, is shown before anything is
 * saved. Import then saves all of it or nothing, says so, and closes the dialog.
 */
@Component({
  selector: 'll-translation-import-dialog',
  templateUrl: './import-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'grid gap-4' },
  // All of the dialog: a file dropped beside a smaller target would be opened by the browser, in place of the app.
  hostDirectives: [FileDragAndDropDirective],
  imports: [
    HlmDialogImports,
    ReactiveFormsModule,
    HlmButtonImports,
    HlmCheckboxImports,
    HlmFieldImports,
    HlmIconImports,
    HlmSelectImports,
    HlmSpinnerImports,
    HlmTabsImports,
    LocaleIconComponent,
    PlaceholderDifferenceComponent,
    InViewDirective,
    FormatFileSizePipe,
  ],
  providers: [provideIcons({ lucideUpload, lucideUploadCloud, lucideFileJson, lucideCircleAlert, lucideCircleCheck, lucideTriangleAlert })],
})
export class ImportDialogComponent {
  private readonly fb = inject(FormBuilder);
  private readonly dialogRef = inject<BrnDialogRef<void>>(BrnDialogRef);
  private readonly translationService = inject(TranslationService);
  private readonly notificationService = inject(NotificationService);

  /** Required: the locale picker is built from it. */
  readonly context = injectBrnDialogContext<ImportDialogContext>();

  readonly form = this.fb.group({
    locale: this.fb.control<string | null>(null, [Validators.required]),
    replace: this.fb.nonNullable.control(true),
  });
  private readonly locale = toSignal(this.form.controls.locale.valueChanges.pipe(startWith(null)), { requireSync: true });
  readonly replace = toSignal(this.form.controls.replace.valueChanges.pipe(startWith(true)), { requireSync: true });

  readonly file = signal<File | undefined>(undefined);
  /** The file can't be read at all: another one has to be chosen. */
  readonly fileError = signal<'type' | 'size' | 'texts-size' | 'keys' | 'unreadable' | undefined>(undefined);
  private readonly content = signal<TranslationFileContent | undefined>(undefined);
  /** What can be compared: the texts without the keys the file itself has wrong, so all problems show at once. */
  private readonly comparable = computed(() => {
    const content = this.content();
    if (!content) return undefined;
    const wrong = new Set(content.problems.map(it => it.key));
    return Object.fromEntries(Object.entries(content.values).filter(([key]) => !wrong.has(key)));
  });

  /** Compares again when it changes: another file or locale, or Try Again. */
  private readonly attempt = signal(0);
  private readonly request = computed(() => {
    this.attempt();
    const [locale, values] = [this.locale(), this.comparable()];
    return locale && values && Object.keys(values).length ? { locale, values } : undefined;
  });
  readonly check = toSignal(
    toObservable(this.request).pipe(
      switchMap(request =>
        request
          ? this.translationService.checkImport(this.context.spaceId, request).pipe(
              map((result): Check => ({ status: 'done', ...result })),
              catchError((error: unknown) =>
                of<Check>({ status: 'failed', message: apiErrorMessage(error, 'The file can not be compared with the space.') }),
              ),
              startWith<Check>({ status: 'running' }),
            )
          : of(undefined),
      ),
    ),
  );

  readonly problems = computed<TranslationFileProblem[]>(() => {
    const check = this.check();
    const invalid = check?.status === 'done' ? check.invalid : [];
    return [
      ...(this.content()?.problems ?? []),
      ...invalid.map(key => ({
        key,
        message: 'A new key starts with a letter, ends with a letter or digit, and has only letters, digits, -, _ and . (at most 150).',
      })),
    ];
  });
  readonly problemsShown = computed(() => this.problems().slice(0, ROWS_STEP));

  /** The keys of the file by what the import does to them; undefined until compared, or while something is wrong. */
  readonly rows = computed<Record<Tab, ImportRow[]> | undefined>(() => {
    const [check, values] = [this.check(), this.comparable()];
    if (check?.status !== 'done' || !values || this.problems().length) return undefined;
    const known = new Set([...check.changed.map(it => it.key), ...check.added, ...check.created]);
    const placeholders = new Map(check.placeholders.map(it => [it.key, it]));
    /** Those with other placeholders than the original first: a long list would hide them. */
    const withPlaceholders = (rows: ImportRow[]) => {
      const all = rows.map(row => ({ ...row, placeholders: placeholders.get(row.key) }));
      return [...all.filter(it => it.placeholders), ...all.filter(it => !it.placeholders)];
    };
    return {
      changed: withPlaceholders(check.changed.map(({ key, value }) => ({ key, current: value, value: values[key] }))),
      added: withPlaceholders(check.added.map(key => ({ key, value: values[key] }))),
      created: check.created.map(key => ({ key, value: values[key] })),
      unchanged: Object.entries(values)
        .filter(([key]) => !known.has(key))
        .map(([key, value]) => ({ key, value })),
    };
  });
  readonly tabs = computed(() => {
    const rows = this.rows();
    if (!rows) return [];
    return [
      { id: 'changed' as const, label: 'Changed', rows: rows.changed },
      { id: 'added' as const, label: 'New text', rows: rows.added },
      { id: 'created' as const, label: 'New key', rows: rows.created },
      { id: 'unchanged' as const, label: 'Unchanged', rows: rows.unchanged },
    ];
  });
  /** The tabs with texts the import saves with other placeholders than the original, and how many there are. */
  readonly placeholders = computed(() => {
    const rows = this.rows();
    const count = (of: ImportRow[] = []) => of.filter(it => it.placeholders).length;
    const [changed, added] = [this.replace() ? count(rows?.changed) : 0, count(rows?.added)];
    return { changed: !!changed, added: !!added, total: changed + added };
  });
  /** Opens on what changes. */
  readonly tab = linkedSignal<string>(() => this.tabs().find(it => it.rows.length)?.id ?? 'changed');
  readonly shown = linkedSignal<{ tab: string; rows: unknown }, number>({
    source: () => ({ tab: this.tab(), rows: this.rows() }),
    computation: () => ROWS_STEP,
  });

  /** The values the locale doesn't have yet, those of new keys included. */
  private readonly adding = computed(() => {
    const rows = this.rows();
    return rows ? rows.added.length + rows.created.length : 0;
  });
  /** How many values the import saves. */
  readonly importing = computed(() => this.adding() + (this.replace() ? (this.rows()?.changed.length ?? 0) : 0));
  readonly importLabel = computed(() => (this.importing() ? `Import ${plural(this.importing(), 'value')}` : 'Import'));
  readonly replaceHint = computed(() => {
    const rows = this.rows();
    if (!rows) return '';
    const { changed } = rows;
    if (!this.replace())
      return changed.length === 1
        ? 'The changed key keeps the value it has.'
        : `The ${count(changed.length)} changed keys keep the value they have.`;
    return this.adding() ? `Untick it to import the ${plural(this.adding(), 'new value')} only.` : '';
  });

  /** Why there is nothing to import; undefined when there is, or before that is known. */
  readonly nothing = computed(() => {
    const values = this.comparable();
    if (!values || this.problems().length) return undefined;
    const total = Object.keys(values).length;
    if (!total) return 'Nothing to import: the file has no texts.';
    const rows = this.rows();
    if (!rows || rows.changed.length || this.adding()) return undefined;
    const locale = this.localeItemToString(this.locale() ?? '');
    return total === 1
      ? `Nothing to import: its key already has this ${locale} value.`
      : `Nothing to import: all ${count(total)} keys already have these ${locale} values.`;
  });
  readonly empty = computed(() => {
    const length = this.content()?.empty.length;
    return length ? `${plural(length, 'key')} without a text ${length === 1 ? 'is' : 'are'} left out.` : undefined;
  });

  /** The file is fine and waits for its locale only. */
  readonly needsLocale = computed(() => !this.locale() && !this.problems().length && !!Object.keys(this.comparable() ?? {}).length);

  readonly saving = signal(false);

  protected readonly count = count;

  protected readonly localeItemToString = (value: string): string => {
    return this.context.locales.find(l => l.id === value)?.name ?? value;
  };

  constructor() {
    inject(FileDragAndDropDirective).filesChanges.subscribe(files => this.onFilesDropped(files));
  }

  onFileInput(event: Event): void {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    const file = input.files?.[0];
    // The same file, corrected, can be chosen again.
    input.value = '';
    if (file) void this.choose(file);
  }

  onFilesDropped(files: File[]): void {
    if (files.length) void this.choose(files[0]);
  }

  /** Reads the file; its name may tell the locale (`de.json`, or `my-space-de.json` as an export is named). */
  async choose(file: File): Promise<void> {
    if (this.saving()) return;
    const name = file.name.toLowerCase();
    this.file.set(file);
    this.content.set(undefined);
    this.fileError.set(!name.endsWith('.json') ? 'type' : file.size > REQUEST_MAX_BYTES ? 'size' : undefined);
    if (this.fileError()) return;
    const fromName = this.context.locales
      .filter(({ id }) => name === `${id.toLowerCase()}.json` || name.endsWith(`-${id.toLowerCase()}.json`))
      // `site-de-ch.json`: German (Switzerland), not a locale called `ch`.
      .sort((a, b) => b.id.length - a.id.length)[0];
    if (fromName) this.form.patchValue({ locale: fromName.id });

    let text: string;
    try {
      text = await file.text();
    } catch {
      if (this.file() === file) this.fileError.set('unreadable');
      return;
    }
    // Another file was chosen meanwhile.
    if (this.file() !== file) return;
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      // Told as a file that is no JSON object.
    }
    const content = readTranslationFile(json);
    // Nested keys are written out in full in the request, so it can be larger than the file.
    if (new Blob([JSON.stringify(content.values)]).size + REQUEST_OVERHEAD_BYTES > REQUEST_MAX_BYTES) this.fileError.set('texts-size');
    else if (Object.keys(content.values).length + REQUEST_OVERHEAD_VALUES > REQUEST_MAX_VALUES) this.fileError.set('keys');
    else this.content.set(content);
  }

  tryAgain(): void {
    this.attempt.update(it => it + 1);
  }

  /** The marker at the end of the rows shown came into view: shows more of them. */
  onRowsEndInView(inView: boolean): void {
    if (inView) this.shown.update(it => it + ROWS_STEP);
  }

  save(): void {
    const request = this.request();
    if (!request || !this.importing() || this.saving()) return;
    this.saving.set(true);
    this.form.disable({ emitEvent: false });
    // Not ended with the dialog: closed meanwhile, the import still says how it went.
    this.translationService.import(this.context.spaceId, { ...request, replace: this.replace() }).subscribe({
      next: result => {
        this.notificationService.success(`Translation Import finished: ${describeResult(result)}`);
        this.dialogRef.close();
      },
      error: (error: unknown) => {
        this.notificationService.error(apiErrorMessage(error, 'Translations can not be imported.'));
        this.saving.set(false);
        this.form.enable({ emitEvent: false });
        // The space may have changed since: shows what the import would do now.
        this.tryAgain();
      },
    });
  }
}
