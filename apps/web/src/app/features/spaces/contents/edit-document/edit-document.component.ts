import { ClipboardModule } from '@angular/cdk/clipboard';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  linkedSignal,
  OnInit,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { FormErrorHandlerService } from '@core/error-handler/form-error-handler.service';
import { confirmLeavingPage, DirtyFormGuardComponent } from '@core/guards/dirty-form.guard';
import { ContentService } from '@core/services/content.service';
import { NotificationService } from '@core/services/notification.service';
import { PlatformService } from '@core/services/platform.service';
import { SpaceTokenService } from '@core/services/space-token.service';
import { TranslateService } from '@core/services/translate.service';
import { LocalSettingsStore } from '@core/stores/local-settings.store';
import { SpaceStore } from '@core/stores/space.store';
import { serverReason } from '@core/utils/api-error';
import { normalizeContent } from '@core/utils/content-data';
import { ObjectUtils } from '@core/utils/object-utils.service';
import { translateErrorMessage } from '@core/utils/translate-error';
import {
  CONTENT_DEFAULT_LOCALE,
  CONTENT_WRITERS,
  ContentData,
  ContentDocument,
  ContentKind,
  extractContent,
  hasRole,
  Locale,
  Schema,
  SchemaFieldKind,
  SchemaType,
} from '@localess/shared';
import { provideIcons } from '@ng-icons/core';
import {
  lucideAlertCircle,
  lucideArrowLeft,
  lucideChevronDown,
  lucideCircleQuestionMark,
  lucideCopy,
  lucideEarth,
  lucideEllipsis,
  lucideEllipsisVertical,
  lucideFolderRoot,
  lucideFormInput,
  lucideLanguages,
  lucidePencil,
  lucidePlus,
  lucideSave,
  lucideTriangleAlert,
  lucideUpload,
  lucideVectorSquare,
  lucideWebhookOff,
} from '@ng-icons/lucide';
import { DIALOG_WIDTH_SM } from '@shared/components/dialog/dialog-width';
import { LocaleIconComponent } from '@shared/components/locale-icon';
import {
  TranslateLocaleDialogComponent,
  TranslateLocaleDialogContext,
  TranslateLocaleDialogResult,
} from '@shared/components/translate-locale-dialog';
import { SplitterValueDirective } from '@shared/directives/splitter-value.directive';
import { ContentError } from '@shared/models/content.model';
import { toProviderLocale } from '@shared/models/locale.model';
import { HasRolePipe } from '@shared/pipes/has-role.pipe';
import { HlmAccordionImports } from '@spartan-ng/helm/accordion';
import { HlmBreadcrumbImports } from '@spartan-ng/helm/breadcrumb';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmButtonGroupImports } from '@spartan-ng/helm/button-group';
import { HlmDialogService } from '@spartan-ng/helm/dialog';
import { HlmDropdownMenuImports } from '@spartan-ng/helm/dropdown-menu';
import { HlmIconImports } from '@spartan-ng/helm/icon';
import { HlmKbdImports } from '@spartan-ng/helm/kbd';
import { HlmProgressImports } from '@spartan-ng/helm/progress';
import { HlmResizableImports } from '@spartan-ng/helm/resizable';
import { HlmScrollAreaImports } from '@spartan-ng/helm/scroll-area';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { HlmToggleGroupImports } from '@spartan-ng/helm/toggle-group';
import { HlmTooltipImports } from '@spartan-ng/helm/tooltip';
import { NgScrollbarModule } from 'ngx-scrollbar';
import { filter, finalize, last, take, tap } from 'rxjs/operators';
import { v4 } from 'uuid';

import { ContentPreviewComponent } from '../content-preview/content-preview.component';
import { EditDocumentSchemaComponent } from '../edit-document-schema/edit-document-schema.component';
import { SchemaFieldFocus, SchemaSelectChange } from '../edit-document-schema/edit-document-schema.model';
import {
  BlockAction,
  blockActions,
  duplicateBlock,
  findBlock,
  fullAt,
  isInDeprecatedField,
  isInList,
  moveBlockDown,
  moveBlockUp,
  removeBlock,
} from '../shared/block-actions';
import { collectTranslatableFields, dropIdleTranslations } from '../shared/content.utils';
import { ContentHelperService } from '../shared/content-helper.service';
import { DeletedSchemaBlockComponent } from '../shared/deleted-schema-block/deleted-schema-block.component';
import { DocumentStatusComponent } from '../shared/document-status/document-status.component';
import { findStaleValues, StaleTargets } from '../shared/stale-content';
import { TranslatableField } from '../shared/translatable-field.model';
import { TranslateProgressDialogComponent, TranslateProgressDialogContext } from '../shared/translate-progress-dialog';
import { SchemaPathItem } from './edit-document.model';
import { LiveEditService } from './live-edit.service';

@Component({
  selector: 'll-content-document-edit',
  templateUrl: './edit-document.component.html',
  styleUrls: ['./edit-document.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(window:keydown)': 'captureKeyboard($event)',
  },
  imports: [
    ClipboardModule,
    HasRolePipe,
    CommonModule,
    ContentPreviewComponent,
    EditDocumentSchemaComponent,
    DeletedSchemaBlockComponent,
    HlmResizableImports,
    SplitterValueDirective,
    HlmBreadcrumbImports,
    HlmIconImports,
    HlmButtonImports,
    HlmToggleGroupImports,
    HlmTooltipImports,
    HlmDropdownMenuImports,
    HlmSpinnerImports,
    HlmProgressImports,
    HlmScrollAreaImports,
    NgScrollbarModule,
    HlmButtonGroupImports,
    HlmAccordionImports,
    HlmKbdImports,
    DocumentStatusComponent,
    LocaleIconComponent,
  ],
  providers: [
    LiveEditService,
    provideIcons({
      lucideFolderRoot,
      lucideArrowLeft,
      lucideFormInput,
      lucideVectorSquare,
      lucideAlertCircle,
      lucideTriangleAlert,
      lucideSave,
      lucideUpload,
      lucideEllipsisVertical,
      lucidePencil,
      lucideEarth,
      lucideChevronDown,
      lucidePlus,
      lucideCircleQuestionMark,
      lucideEllipsis,
      lucideWebhookOff,
      lucideCopy,
      lucideLanguages,
    }),
  ],
})
export class EditDocumentComponent implements OnInit, DirtyFormGuardComponent {
  private readonly router = inject(Router);
  readonly platformService = inject(PlatformService);
  private readonly cd = inject(ChangeDetectorRef);
  private readonly contentService = inject(ContentService);
  private readonly spaceTokenService = inject(SpaceTokenService);
  private readonly notificationService = inject(NotificationService);
  private readonly dialog = inject(HlmDialogService);
  private readonly contentHelperService = inject(ContentHelperService);
  private readonly liveEdit = inject(LiveEditService);
  private readonly translateService = inject(TranslateService);
  readonly fe = inject(FormErrorHandlerService);

  // Input
  spaceId = input.required<string>();
  contentId = input.required<string>();
  document = input.required<ContentDocument>();
  /** Every document of the space with its path, from `SpaceStore` (live): the Link field's choices. */
  documents = computed(() => this.spaceStore.contentDocuments());
  schemas = computed(() => this.spaceStore.schemas());
  // Computed out of inputs
  rootSchema = computed(() => this.schemas().find(it => it.name === this.document().schema));
  /** Whether the editor can show the document: its schema arrived, or the schemas did without it (it was deleted). */
  formReady = computed(() => !!this.rootSchema() || this.spaceStore.schemasLoaded());
  documentUpdatedAt = linkedSignal(() => this.document().updatedAt);
  documentPublishedAt = linkedSignal(() => this.document().publishedAt);
  //Store
  spaceStore = inject(SpaceStore);
  settingsStore = inject(LocalSettingsStore);

  /** Without a role that writes contents the document can be read, not changed: nothing here can end up unsaved. */
  readonly readOnly = computed(() => !hasRole({ role: this.spaceStore.role() }, CONTENT_WRITERS));

  previewComponent = viewChild(ContentPreviewComponent);

  selectedSpace = computed(() => this.spaceStore.selectedSpace());
  // Locales
  availableLocales = computed<Locale[]>(() => {
    const defaultLocale = this.spaceStore.defaultLocale();
    if (defaultLocale) {
      return this.spaceStore.locales().map(locale => {
        if (locale.id === defaultLocale.id) {
          return {
            id: CONTENT_DEFAULT_LOCALE.id,
            name: `${locale.name} (${CONTENT_DEFAULT_LOCALE.name})`,
          };
        }
        return locale;
      });
    }
    return [];
  });
  availableLocalesMap = computed(() => new Map<string, string>(this.availableLocales().map(it => [it.id, it.name])));

  // Keeps the chosen locale while it exists: the space list is live and re-emits whenever any space changes, and
  // following it reset the editor to the default locale mid-edit.
  selectedLocale = linkedSignal<Locale[], Locale>({
    source: this.availableLocales,
    computation: (locales, previous) => locales.find(it => it.id === previous?.value.id) ?? locales[0] ?? CONTENT_DEFAULT_LOCALE,
  });
  hoverSchemaPath = signal<string[] | undefined>(undefined);
  hoverSchemaField = signal<string | undefined>(undefined);
  clickSchemaField = signal<SchemaFieldFocus | undefined>(undefined);
  schemaPath = linkedSignal<SchemaPathItem[]>(() => {
    if (this.formReady()) {
      return [
        {
          contentId: this.documentData._id,
          schemaName: this.documentData._schema,
          fieldName: '',
        },
      ];
    }
    return [];
  });
  isSamePath = computed(() => {
    const uiPath = this.schemaPath().map(it => it.contentId);
    return ObjectUtils.isEqual(uiPath, this.hoverSchemaPath());
  });
  schemaMapByName = computed(() => new Map<string, Schema>(this.schemas().map(it => [it.name, it])));
  /** Whether a referenced document or file still exists, once their lists arrived: until then, none counts as deleted. */
  private readonly targetLookups = computed<Pick<StaleTargets, 'documentExists' | 'assetExists'>>(() => {
    const contentById = this.spaceStore.contentsLoaded() ? this.spaceStore.contentById() : undefined;
    const assetFileById = this.spaceStore.assetFilesLoaded() ? this.spaceStore.assetFileById() : undefined;
    return {
      documentExists: contentById && (id => contentById.get(id)?.kind === ContentKind.DOCUMENT),
      assetExists: assetFileById && (id => assetFileById.has(id)),
    };
  });
  /** What the document's values point to, to find the ones pointing to something deleted (`findStaleValues`). */
  staleTargets = computed<StaleTargets>(() => ({ ...this.targetLookups(), schemas: this.schemaMapByName() }));

  documentData: ContentData = { _id: '', _schema: '' };
  /** Bumped to rebuild the schema form after a bulk translation mutates the document in place. */
  formRefresh = signal(0);
  selectedDocumentData: ContentData = { _id: '', _schema: '' };
  documentIdsTree: Map<string, string[]> = new Map<string, string[]>();
  // Every block id of the open document, so the preview can tell whether the page shows it.
  readonly documentBlockIds = signal<ReadonlySet<string>>(new Set());
  private savedDocumentData = signal<ContentData | undefined>(undefined);

  contentErrors: ContentError[] = [];

  //Loadings
  isLoading = signal(false);
  isPublishLoading = signal(false);
  isSaveLoading = signal(false);
  /** A Translate Locale is filling the document: nothing else may change or save it. */
  private translating = false;
  private readonly destroyRef = inject(DestroyRef);

  isResizing = signal(false);

  constructor() {
    confirmLeavingPage(this);
    // Save checks that every asset still exists: the files are read once the space has a field that holds them.
    effect(() => {
      const holdsAssets = this.schemas().some(
        it =>
          (it.type === SchemaType.ROOT || it.type === SchemaType.NODE) &&
          it.fields?.some(field => field.kind === SchemaFieldKind.ASSET || field.kind === SchemaFieldKind.ASSETS),
      );
      if (holdsAssets) untracked(() => this.spaceStore.loadAssetFiles());
    });
    // The blocks are found through the schemas, which may load after the document and the preview (and are live):
    // without this the tree kept only the root, so hovering or clicking a block on the page did nothing in the form,
    // and a page that connected first never got its content.
    effect(() => {
      this.schemaMapByName();
      untracked(() => {
        this.generateDocumentIdsTree();
        this.sendCurrentContentToApp();
      });
    });
  }

  ngOnInit(): void {
    const document = this.document();
    // Initialize document data
    if (document.kind === ContentKind.DOCUMENT) {
      if (document.data === undefined) {
        // The document's own schema name: the space's schemas may not have loaded yet (a deep link into another
        // space), and an empty `_schema` left the editor without fields for good.
        this.documentData = {
          _id: v4(),
          _schema: document.schema,
        };
      } else if (typeof document.data === 'string') {
        this.documentData = normalizeContent(JSON.parse(document.data));
      } else {
        this.documentData = normalizeContent(document.data);
      }
      this.selectedDocumentData = this.documentData;
      this.savedDocumentData.set(normalizeContent(this.documentData));
    }
    this.generateDocumentIdsTree();
  }

  get isFormDirty(): boolean {
    const saved = this.savedDocumentData();
    if (saved !== undefined) {
      return !ObjectUtils.isEqual(normalizeContent(saved), normalizeContent(this.documentData));
    }

    const data = this.document().data;
    if (data === undefined) {
      return false;
    }

    const originalData = typeof data === 'string' ? JSON.parse(data) : data;
    const normalizedOriginal = normalizeContent(originalData);
    const normalizedCurrent = normalizeContent(this.documentData);

    return !ObjectUtils.isEqual(normalizedOriginal, normalizedCurrent);
  }

  /**
   * After a save, tells the user how many stored values point to something deleted (`findStaleValues`), and answers
   * whether there were any: the save keeps them, the API leaves them out, and the editor flags each with a Remove button.
   */
  private warnAboutStaleValues(): boolean {
    const stale = findStaleValues(this.documentData, this.staleTargets()).length;
    if (!stale) return false;
    this.notificationService.warning(
      `Saved in draft. ${stale} ${stale === 1 ? 'value points' : 'values point'} to deleted content (a document, file, schema or option): the API leaves ${stale === 1 ? 'it' : 'them'} out. ${stale === 1 ? 'It is' : 'They are'} flagged in red, with a Remove button.`,
    );
    return true;
  }

  publish(): void {
    this.isPublishLoading.set(true);
    this.contentService.publish(this.spaceId(), this.contentId()).subscribe({
      next: () => {
        this.notificationService.success('Content has been published.');
        this.previewComponent()?.sendEvent({ type: 'publish', documentId: this.contentId() });
        this.documentPublishedAt.set(new Date().toISOString());
      },
      error: () => {
        this.notificationService.error('Content can not be published.');
        this.stopPublishLoading();
      },
      complete: () => this.stopPublishLoading(),
    });
  }

  unpublish(): void {
    this.isPublishLoading.set(true);
    this.contentService.unpublish(this.spaceId(), this.contentId()).subscribe({
      next: () => {
        this.notificationService.success('Content has been unpublished.');
        this.previewComponent()?.sendEvent({ type: 'unpublish', documentId: this.contentId() });
        this.documentPublishedAt.set(undefined);
      },
      error: () => {
        this.notificationService.error('Content can not be unpublished.');
        this.stopPublishLoading();
      },
      complete: () => this.stopPublishLoading(),
    });
  }

  save(): void {
    if (this.readOnly()) return;
    this.isSaveLoading.set(true);

    const targets = this.targetLookups();
    this.contentErrors = [];
    this.contentErrors.push(
      ...this.contentHelperService.validateContent(this.documentData, this.schemas(), CONTENT_DEFAULT_LOCALE.id, targets),
    );
    for (const locale of this.spaceStore.locales()) {
      this.contentErrors.push(...this.contentHelperService.validateContent(this.documentData, this.schemas(), locale.id, targets));
    }

    if (this.contentErrors.length === 0) {
      dropIdleTranslations(this.documentData, this.schemaMapByName());
      this.contentService.updateData(this.spaceId(), this.contentId(), this.documentData).subscribe({
        next: () => {
          if (!this.warnAboutStaleValues()) this.notificationService.success('Content has been saved in draft.');
          this.previewComponent()?.sendEvent({ type: 'save', documentId: this.contentId() });
          this.liveEdit.forget();
          this.documentUpdatedAt.set(new Date().toISOString());
          this.savedDocumentData.set(normalizeContent(this.documentData));
        },
        error: (err: unknown) => {
          // Refused (409): a file picked here was deleted meanwhile; the server names the field.
          const reason = err instanceof HttpErrorResponse && err.status === 409 ? serverReason(err) : undefined;
          this.notificationService.error('Content can not be saved.', ...(reason ? [{ description: reason }] : []));
          // An error ends the request without `complete`: Save must work again.
          this.stopSaveLoading();
        },
        complete: () => this.stopSaveLoading(),
      });
    } else {
      this.notificationService.error('Content is not valid. Please check all fields are filled correctly.');
      this.isSaveLoading.set(false);
    }
  }

  /** After a publish or unpublish, failed or not (an error ends the request without `complete`). */
  private stopPublishLoading(): void {
    setTimeout(() => {
      this.isPublishLoading.set(false);
      this.cd.markForCheck();
    }, 1000);
  }

  private stopSaveLoading(): void {
    setTimeout(() => {
      this.isSaveLoading.set(false);
      this.cd.markForCheck();
    }, 1000);
  }

  back(): void {
    this.router.navigate(['features', 'spaces', this.spaceId(), 'contents']);
  }

  openApiV1InNewTab(locale: string, token: string, version?: 'draft'): void {
    const url = new URL(`${location.origin}/api/cdn/v1/spaces/${this.spaceId()}/contents/${this.contentId()}`);
    if (locale !== CONTENT_DEFAULT_LOCALE.id) {
      url.searchParams.set('locale', locale);
    }
    if (version) {
      url.searchParams.set('version', version);
    }
    url.searchParams.set('token', token);
    // url.searchParams.set('resolveReference', 'true');
    // url.searchParams.set('resolveLink', 'true');
    // url.searchParams.set('resolveAsset', 'true');
    window.open(url, '_blank');
  }

  openDraftV1InNewTab(locale: string): void {
    this.withTemporaryToken(token => this.openApiV1InNewTab(locale, token, 'draft'));
  }

  openPublishedV1InNewTab(locale: string): void {
    this.withTemporaryToken(token => this.openApiV1InNewTab(locale, token));
  }

  /** Calls `open` with the user's temporary token; a toast when there is none. */
  private withTemporaryToken(open: (token: string) => void): void {
    this.spaceTokenService.temporaryToken(this.spaceId()).subscribe({
      next: open,
      error: () => this.notificationService.error('The link could not be opened'),
    });
  }

  onSchemaChange(event: SchemaSelectChange): void {
    this.navigateToSchemaForwards({
      contentId: event.contentId,
      schemaName: event.schemaName,
      fieldName: event.fieldName,
    });
  }

  navigateToSchemaForwards(pathItem: SchemaPathItem): void {
    const field = this.selectedDocumentData[pathItem.fieldName] as ContentData | ContentData[] | undefined;
    const next: ContentData | undefined = Array.isArray(field) ? field.find(it => it._id == pathItem.contentId) : field;
    if (!next) {
      console.warn('navigateToSchemaForwards: target not found, aborting navigation', pathItem);
      return;
    }
    this.schemaPath.update(it => [...it, pathItem]);
    this.selectedDocumentData = next;
    this.sendSelection();
  }

  navigateToSchemaBackwards(pathItem: SchemaPathItem): void {
    const idx = this.schemaPath().findIndex(it => it.contentId == pathItem.contentId);
    const truncatedPath = this.schemaPath().slice(0, idx + 1);
    // Select Root
    if (idx == 0) {
      this.schemaPath.set(truncatedPath);
      this.selectedDocumentData = this.documentData;
    } else {
      let localSelectedContent: ContentData | undefined = this.documentData;
      for (const path of truncatedPath) {
        if (path.fieldName === '') continue;
        const field = localSelectedContent[path.fieldName] as ContentData | ContentData[] | undefined;
        localSelectedContent = Array.isArray(field) ? field.find(it => it._id == path.contentId) : field;
        if (!localSelectedContent) break;
      }
      if (!localSelectedContent) {
        console.warn('navigateToSchemaBackwards: intermediate node not found, falling back to root', pathItem);
        this.schemaPath.set(this.schemaPath().slice(0, 1));
        this.selectedDocumentData = this.documentData;
      } else {
        this.schemaPath.set(truncatedPath);
        this.selectedDocumentData = localSelectedContent;
      }
    }
    this.sendSelection();
  }

  /**
   * Tells the page which block the form shows. `root` lets the sync script clear its selection
   * highlight instead of outlining the whole page. The sync script works out the block's toolbar
   * from the document it last received in `input`/`change`; `readOnly` tells it to show none.
   */
  private sendSelection(): void {
    const readOnly = this.readOnly() || undefined;
    const path = this.schemaPath();
    const selected = path.at(-1);
    if (!selected) return;
    if (path.length === 1) {
      this.previewComponent()?.sendEvent({
        type: 'enterSchema',
        id: selected.contentId,
        schema: selected.schemaName,
        root: true,
        readOnly,
      });
    } else {
      this.previewComponent()?.sendEvent({ type: 'enterSchema', id: selected.contentId, schema: selected.schemaName, readOnly });
    }
  }

  generateDocumentIdsTree() {
    const nodeIterator: { path: string[]; data: ContentData }[] = [
      {
        path: [this.documentData._id],
        data: this.documentData,
      },
    ];
    // From scratch: a removed block is no longer part of the document.
    this.documentIdsTree.clear();
    let node = nodeIterator.shift();
    while (node) {
      this.documentIdsTree.set(node.data._id, node.path);
      const schema = this.schemaMapByName().get(node.data._schema);
      if (schema && (schema.type === SchemaType.ROOT || schema.type === SchemaType.NODE)) {
        for (const field of schema.fields || []) {
          if (field.kind === SchemaFieldKind.SCHEMA) {
            const cData: ContentData | undefined = node.data[field.name] as ContentData | undefined;
            if (cData) {
              nodeIterator.push({ path: [...node.path, cData._id], data: cData });
            }
          }
          if (field.kind === SchemaFieldKind.SCHEMAS) {
            const cData: ContentData[] | undefined = node.data[field.name] as ContentData[] | undefined;
            for (const content of cData || []) {
              if (cData) {
                nodeIterator.push({ path: [...node.path, content._id], data: content });
              }
            }
          }
        }
      }
      node = nodeIterator.shift();
    }
    this.documentBlockIds.set(new Set(this.documentIdsTree.keys()));
    // The errors of a removed block went with it: there is nothing left to open.
    this.contentErrors = this.contentErrors.filter(it => this.documentIdsTree.has(it.contentId));
  }

  captureKeyboard(event: KeyboardEvent): void {
    // Ctrl + S to Save
    if (this.platformService.isActionSave(event)) {
      event.preventDefault();
      if (!this.translating) this.save();
    }
  }

  onPreviewConnected(): void {
    this.liveEdit.forget();
    this.sendCurrentContentToApp();
  }

  /** An item of the Errors list: its locale, its block, its field. */
  onErrorSelect(error: ContentError): void {
    const locale = this.availableLocales().find(it => it.id === error.locale);
    if (locale) this.selectedLocale.set(locale);
    this.onPreviewSchemaSelect({ id: error.contentId, schema: error.schema, field: error.fieldName });
  }

  onPreviewSchemaSelect(event: { id: string; schema: string; field?: string }): void {
    const { id, field } = event;
    // find element path
    const contentIdIteration = ObjectUtils.clone(this.documentIdsTree.get(id)) || [];
    // Iterative traversing content and validating fields.
    let selectedContentId = contentIdIteration.shift();
    // check Root Schema
    if (this.documentData._id === selectedContentId) {
      const rootSchema = this.schemaMapByName().get(this.documentData._schema);
      if (rootSchema) {
        this.navigateToSchemaBackwards({
          contentId: this.documentData._id,
          schemaName: this.documentData._schema,
          fieldName: '',
        });
        selectedContentId = contentIdIteration.shift();
      } else {
        console.warn(`onPreviewSchemaSelect: schema "${this.documentData._schema}" not found`);
        return;
      }
    } else {
      console.warn(`onPreviewSchemaSelect: element "${id}" not found in the current document`);
      return;
    }
    // Navigate to child
    while (selectedContentId) {
      const schema = this.schemaMapByName().get(this.selectedDocumentData._schema);
      if (schema && (schema.type === SchemaType.ROOT || schema.type === SchemaType.NODE)) {
        schemaFieldsLoop: for (const schemaField of schema.fields || []) {
          if (schemaField.kind === SchemaFieldKind.SCHEMA) {
            const cData: ContentData | undefined = this.selectedDocumentData[schemaField.name] as ContentData | undefined;
            if (cData && cData._id === selectedContentId) {
              this.navigateToSchemaForwards({
                contentId: selectedContentId!,
                fieldName: schemaField.name,
                schemaName: cData._schema,
              });
              break;
            }
          }
          if (schemaField.kind === SchemaFieldKind.SCHEMAS) {
            const cData: ContentData[] | undefined = this.selectedDocumentData[schemaField.name] as ContentData[] | undefined;
            for (const content of cData || []) {
              if (content._id === selectedContentId) {
                this.navigateToSchemaForwards({
                  contentId: selectedContentId,
                  fieldName: schemaField.name,
                  schemaName: content._schema,
                });
                break schemaFieldsLoop;
              }
            }
          }
        }
        selectedContentId = contentIdIteration.shift();
      } else {
        console.warn(`onPreviewSchemaSelect: schema "${this.selectedDocumentData._schema}" not found`);
        return;
      }
    }
    // After the walk, so a field of the document itself (no block in between) is focused too.
    this.clickSchemaField.set(field ? { id, field } : undefined);
  }

  onPreviewSchemaHover(event: { id: string; field?: string }): void {
    const contentIdIteration = ObjectUtils.clone(this.documentIdsTree.get(event.id)) || [];
    this.hoverSchemaPath.set(contentIdIteration);
    this.hoverSchemaField.set(event.field);
  }

  onPreviewSchemaLeave(): void {
    this.hoverSchemaPath.set(undefined);
    this.hoverSchemaField.set(undefined);
  }

  /**
   * Applies a toolbar click from the preview. Only the selected block has a toolbar, and the action
   * is checked against what the block allows now, so a stale or forged message changes nothing.
   * The result is an unsaved edit, like one made in the form.
   */
  onPreviewBlockAction(event: { id: string; action: BlockAction }): void {
    if (this.readOnly()) return;
    const path = this.schemaPath();
    if (path.length < 2 || path.at(-1)?.contentId !== event.id) return;
    const location = findBlock(this.documentData, event.id, this.schemaMapByName());
    if (!location) return;
    if (!blockActions(location, this.schemaMapByName()).includes(event.action)) {
      // The page's toolbar does not know the schemas: it offers this in every list.
      if (event.action === 'duplicate' && isInList(location)) {
        const what = isInDeprecatedField(location, this.schemaMapByName()) ? 'field' : 'schema';
        const max = fullAt(location, this.schemaMapByName());
        const reason = max === undefined ? `its ${what} is deprecated` : `its field takes at most ${max}`;
        this.notificationService.warning(`Block can not be duplicated: ${reason}.`);
      }
      return;
    }
    if (event.action === 'remove') {
      removeBlock(location);
      // The form showed the removed block, so it goes up to the block that held it.
      this.schemaPath.set(path.slice(0, -1));
      this.selectedDocumentData = location.parent;
      this.onStructureChange();
      this.sendSelection();
      return;
    }
    if (isInList(location)) {
      if (event.action === 'moveUp') moveBlockUp(location);
      if (event.action === 'moveDown') moveBlockDown(location);
      if (event.action === 'duplicate') duplicateBlock(location);
    }
    // The block stays selected; the `change` this sends also updates the page's toolbar.
    this.onStructureChange();
  }

  /** Whether the space's schemas arrived and none is called `name`: a block of it can be read, not edited. */
  isSchemaDeleted(name: string): boolean {
    return this.spaceStore.schemasLoaded() && !this.schemaMapByName().has(name);
  }

  /** Removes the block the form shows from the block that holds it, and takes the form up to that one. */
  removeSelectedBlock(): void {
    const path = this.schemaPath();
    const selected = path.at(-1);
    const parentItem = path.at(-2);
    if (!selected || !parentItem) return;
    this.navigateToSchemaBackwards(parentItem);
    const parent = this.selectedDocumentData;
    const value = parent[selected.fieldName] as ContentData | ContentData[] | undefined;
    if (Array.isArray(value)) {
      const index = value.findIndex(it => it._id === selected.contentId);
      if (index >= 0) removeBlock({ parent, field: selected.fieldName, index });
    } else if (value?._id === selected.contentId) {
      removeBlock({ parent, field: selected.fieldName });
    }
    this.onStructureChange();
  }

  onFormChange(): void {
    this.sendEdit('input');
  }

  onStructureChange(): void {
    this.generateDocumentIdsTree();
    this.sendEdit('change');
  }

  onFormSchemaHover(event: { id: string; schema: string; field?: string }): void {
    this.previewComponent()?.sendEvent({ type: 'hoverSchema', ...event });
  }

  onFormSchemaLeave(): void {
    this.previewComponent()?.sendEvent({ type: 'leaveSchema' });
  }

  private sendCurrentContentToApp(): void {
    // Without its schema the content is extracted without any field, and the page would go blank.
    if (!this.rootSchema()) return;
    this.sendEdit('change');
  }

  /** The document as edited, in the selected locale, with what it points to (`LiveEditService`); nothing without a page. */
  private sendEdit(type: 'input' | 'change'): void {
    if (this.previewComponent()?.iframeStatus() !== 'connected') return;
    const locale = this.selectedLocale().id;
    const data = extractContent(this.documentData, this.schemaMapByName(), locale);
    this.liveEdit.send({
      spaceId: this.spaceId(),
      locale,
      event: { type, documentId: this.contentId(), data },
      send: event => this.previewComponent()?.sendEvent(event),
    });
  }

  copiedSlug() {
    this.notificationService.success(`Slug copied to clipboard.`);
  }

  copiedFullSlug() {
    this.notificationService.success(`Full Slug copied to clipboard.`);
  }

  /**
   * Translates the whole document into the selected locale.
   *
   * Runs against the in-memory document rather than the server's copy, so unsaved edits are
   * included rather than overwritten, and the result is applied to the form for review - nothing
   * reaches the server until the author presses Save.
   */
  openTranslateLocaleDialog(): void {
    this.dialog
      .open<TranslateLocaleDialogResult, TranslateLocaleDialogContext>(TranslateLocaleDialogComponent, {
        context: {
          mode: 'review',
          locales: this.availableLocales(),
          defaultLocale: this.selectedSpace()?.defaultLocale,
          selectedLocale: this.selectedLocale().id,
        },
        contentClass: DIALOG_WIDTH_SM,
      })
      .closed$.pipe(
        take(1),
        filter(it => it !== undefined),
      )
      .subscribe(it => {
        const fields = collectTranslatableFields(this.documentData, this.schemas(), it.sourceLocale, it.targetLocale, {
          overwrite: it.overwrite,
        });
        if (fields.length === 0) {
          this.notificationService.info(this.nothingToTranslate(it));
          return;
        }
        this.translateFields(fields, it);
      });
  }

  /** Why no field was collected: the source has no text at all, or all of it has a translation. */
  private nothingToTranslate({ sourceLocale, targetLocale }: TranslateLocaleDialogResult): string {
    const name = (id: string) => this.availableLocalesMap().get(id) ?? id;
    const texts = collectTranslatableFields(this.documentData, this.schemas(), sourceLocale, targetLocale, { overwrite: true });
    return texts.length
      ? `Nothing to translate: every ${name(sourceLocale)} text already has a ${name(targetLocale)} translation.`
      : `Nothing to translate: the document has no ${name(sourceLocale)} text.`;
  }

  /**
   * Translates the fields step by step behind a dialog with the progress and Cancel, then fills the form with what was
   * translated, also after Cancel or a failure on the way. Leaving the page drops it: nothing is saved here.
   */
  private translateFields(fields: TranslatableField[], { sourceLocale, targetLocale, overwrite }: TranslateLocaleDialogResult): void {
    const total = fields.length;
    const done = signal(0);
    const cancelled = signal(false);
    const progress = this.dialog.open<void, TranslateProgressDialogContext>(TranslateProgressDialogComponent, {
      context: { done, total, cancelled, cancel: () => cancelled.set(true) },
      contentClass: DIALOG_WIDTH_SM,
      disableClose: true,
      closeOnOutsidePointerEvents: false,
      showCloseButton: false,
    });
    this.translating = true;
    const defaultLocaleId = this.selectedSpace()?.defaultLocale?.id;
    this.translateService
      .translateInSteps(
        this.spaceId(),
        {
          items: fields.map(({ id, content, format }) => ({ id, content, format })),
          sourceLocale: toProviderLocale(sourceLocale, defaultLocaleId),
          targetLocale: toProviderLocale(targetLocale, defaultLocaleId),
        },
        cancelled,
      )
      .pipe(
        tap(it => done.set(it.done)),
        last(null, undefined),
        finalize(() => {
          this.translating = false;
          progress.close();
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(result => {
        const items = result?.items ?? [];
        if (items.length) {
          const byId = new Map(fields.map(field => [field.id, field]));
          for (const item of items) byId.get(item.id)?.apply(item.content);
          // The document is mutated in place, so the form has to be rebuilt from it.
          this.formRefresh.update(v => v + 1);
        }
        const translated = `Translated ${items.length} of ${total} fields.`;
        if (result?.error !== undefined) {
          const reason = translateErrorMessage(result.error, 'Locale Translate failed.');
          this.notificationService.error(items.length ? `${translated} ${reason}` : reason);
        } else if (cancelled() && (result?.done ?? 0) < total) {
          // With overwrite, running it again would translate every field again, not the rest.
          const rest = overwrite ? '' : ' Run it again for the rest.';
          this.notificationService.info(items.length ? `${translated} Review them and press Save.${rest}` : 'Translate Locale cancelled.');
        } else if (items.length < total) {
          this.notificationService.error(`${translated} ${total - items.length} could not be translated.`);
        } else {
          this.notificationService.success(`Translated ${items.length} fields. Review them and press Save.`);
        }
      });
  }
}
