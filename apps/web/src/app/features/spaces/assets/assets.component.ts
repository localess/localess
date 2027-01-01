import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, Injector, input } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AssetService } from '@core/services/asset.service';
import { NotificationService } from '@core/services/notification.service';
import { UnsplashService } from '@core/services/unsplash.service';
import { LocalSettingsStore } from '@core/stores/local-settings.store';
import { SpaceStore } from '@core/stores/space.store';
import { apiErrorMessage, serverReason } from '@core/utils/api-error';
import { FOLDER_LIST_FILTERS, FolderList } from '@core/utils/folder-list';
import { assetLocation, breadcrumbs } from '@core/utils/folder-tree';
import { ObjectUtils } from '@core/utils/object-utils.service';
import { pagedResource } from '@core/utils/paged-resource';
import { UploadQueue } from '@core/utils/upload-queue';
import {
  Asset,
  ASSET_FILE_TYPE_MIME,
  AssetFile,
  AssetFileType,
  AssetFolder,
  AssetKind,
  AssetUsage,
  CONTENT_WRITERS,
  hasRole,
  isAssetInUse,
} from '@localess/shared';
import { UnsplashPhoto } from '@localess/shared';
import { provideIcons } from '@ng-icons/core';
import {
  lucideCloudDownload,
  lucideDownload,
  lucideEllipsisVertical,
  lucideFile,
  lucideFileDigit,
  lucideFileImage,
  lucideFileMusic,
  lucideFileSymlink,
  lucideFileText,
  lucideFileUp,
  lucideFileVideoCamera,
  lucideFileX,
  lucideFolder,
  lucideFolderInput,
  lucideFolderPlus,
  lucideFolderRoot,
  lucideLayoutGrid,
  lucideLayoutList,
  lucideLoaderCircle,
  lucidePencil,
  lucideReplace,
  lucideTrash,
  lucideUpload,
  lucideUploadCloud,
} from '@ng-icons/lucide';
import { tablerBrandUnsplash } from '@ng-icons/tabler-icons';
import { AssetCardComponent } from '@shared/components/asset-card/asset-card.component';
import {
  CONFIRMATION_DIALOG_CONTENT_CLASS,
  ConfirmationDialogComponent,
  ConfirmationDialogContext,
  ConfirmationDialogResult,
} from '@shared/components/confirmation-dialog';
import {
  DIALOG_WIDTH_FULL_SCREEN,
  DIALOG_WIDTH_IMAGE_PREVIEW,
  DIALOG_WIDTH_LG,
  DIALOG_WIDTH_SM,
} from '@shared/components/dialog/dialog-width';
import { LlFilterToolbarImports } from '@shared/components/filter-toolbar/filter-toolbar.imports';
import { ImagePreviewDialogComponent } from '@shared/components/image-preview-dialog/image-preview-dialog.component';
import { ImagePreviewDialogContext } from '@shared/components/image-preview-dialog/image-preview-dialog.model';
import { LlPaginatorImports } from '@shared/components/paginator/paginator.imports';
import { LlTableImports, TableDataSource } from '@shared/components/table/table.imports';
import { UnsplashAssetsSelectDialogComponent, UnsplashAssetsSelectDialogContext } from '@shared/components/unsplash-assets-select-dialog';
import { UploadQueueComponent } from '@shared/components/upload-queue';
import { FileDragAndDropDirective } from '@shared/directives/file-drag-and-drop.directive';
import {
  AssetFileImport,
  AssetFileUpdateForm,
  AssetFolderCreateForm,
  AssetFolderUpdateForm,
  fileIcon as resolveFileIcon,
  filePreview as isPreviewableFileType,
} from '@shared/models/asset.model';
import { FormatFileSizePipe } from '@shared/pipes/digital-store.pipe';
import { TimeDurationPipe } from '@shared/pipes/time-duration.pipe';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmBreadcrumbImports } from '@spartan-ng/helm/breadcrumb';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogService } from '@spartan-ng/helm/dialog';
import { HlmDropdownMenuImports } from '@spartan-ng/helm/dropdown-menu';
import { HlmIconImports } from '@spartan-ng/helm/icon';
import { HlmProgressImports } from '@spartan-ng/helm/progress';
import { HlmToggleGroupImports } from '@spartan-ng/helm/toggle-group';
import { HlmTooltipImports } from '@spartan-ng/helm/tooltip';
import { forkJoin, of } from 'rxjs';
import { catchError, filter, map, switchMap, take } from 'rxjs/operators';

import { AssetsSelectDialogComponent, AssetsSelectDialogContext } from '../contents/shared/assets-select-dialog';
import { AddFolderDialogComponent } from './add-folder-dialog/add-folder-dialog.component';
import { EditFileDialogComponent } from './edit-file-dialog/edit-file-dialog.component';
import { EditFileDialogContext } from './edit-file-dialog/edit-file-dialog.model';
import { EditFolderDialogComponent } from './edit-folder-dialog/edit-folder-dialog.component';
import { EditFolderDialogContext } from './edit-folder-dialog/edit-folder-dialog.model';
import { InUseDialogComponent, InUseDialogContext, InUseDialogResult } from './in-use-dialog';
import { MoveDialogComponent, MoveDialogContext, MoveDialogResult } from './move-dialog';
import { ReplaceDialogComponent, ReplaceDialogContext, ReplaceDialogResult } from './replace-dialog';
import { unsplashAlt } from './unsplash-alt';

@Component({
  selector: 'll-assets',
  templateUrl: './assets.component.html',
  styleUrls: ['./assets.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:paste)': 'onPaste($event)',
  },
  imports: [
    AssetCardComponent,
    CommonModule,
    FileDragAndDropDirective,
    LlTableImports,
    LlPaginatorImports,
    LlFilterToolbarImports,
    TimeDurationPipe,
    FormatFileSizePipe,
    HlmButtonImports,
    HlmIconImports,
    HlmBadgeImports,
    HlmDropdownMenuImports,
    HlmToggleGroupImports,
    HlmTooltipImports,
    HlmBreadcrumbImports,
    HlmProgressImports,
    UploadQueueComponent,
  ],
  providers: [
    provideIcons({
      lucideLoaderCircle,
      lucideFileUp,
      lucideFileX,
      lucideFolderPlus,
      lucideUpload,
      lucideFileSymlink,
      tablerBrandUnsplash,
      lucideEllipsisVertical,
      lucideCloudDownload,
      lucideUploadCloud,
      lucideLayoutGrid,
      lucideLayoutList,
      lucideFolderRoot,
      lucideDownload,
      lucidePencil,
      lucideFolderInput,
      lucideReplace,
      lucideTrash,
      lucideFolder,
      lucideFile,
      lucideFileImage,
      lucideFileVideoCamera,
      lucideFileMusic,
      lucideFileText,
      lucideFileDigit,
    }),
  ],
})
export class AssetsComponent {
  private readonly assetService = inject(AssetService);
  private readonly dialog = inject(HlmDialogService);
  private readonly notificationService = inject(NotificationService);
  private readonly injector = inject(Injector);
  readonly unsplashService = inject(UnsplashService);

  // Input
  spaceId = input.required<string>();

  spaceStore = inject(SpaceStore);
  /** Whether the user may change the assets: a drop, a paste and every button that writes ask it. */
  readonly canWrite = computed(() => hasRole({ role: this.spaceStore.role() }, CONTENT_WRITERS));

  private destroyRef = inject(DestroyRef);
  /** The folder shown (`SpaceStore.assetFolderId`): paged, sorted and searched on the server (`GET …/assets`). */
  readonly assetList = new FolderList(this.spaceStore.assetFolderId);
  readonly filters = FOLDER_LIST_FILTERS;
  /** The page shown, in both layouts, live. */
  readonly page = pagedResource({
    list: this.assetList.list,
    load: params => this.assetService.findAll(this.spaceId(), params),
    error: 'Assets can not be loaded.',
  });
  readonly dataSource = new TableDataSource<Asset>(this.page.items, this.injector);
  displayedColumns: string[] = ['icon', 'preview', 'name', 'size', 'type', /*'createdAt',*/ 'updatedAt', 'actions'];
  /** The files being uploaded, three at a time; `ll-upload-queue` shows them. */
  readonly uploads = new UploadQueue(message => this.notificationService.error(message));
  now = Date.now();

  /** Every folder of the space, from `SpaceStore` (live): the breadcrumbs and the paths are built from it. */
  private readonly folderMap = computed(() => new Map(this.spaceStore.assetFolders().map(it => [it.id, it])));
  /** The folders from the root down to the one shown. */
  readonly trail = computed(() => breadcrumbs(this.folderMap(), this.spaceStore.assetFolderId()));
  /** Where each asset is (`~/Images`), for a list from several folders (`deep`); `undefined` otherwise. */
  readonly location = computed(() => {
    const folders = this.folderMap();
    return this.assetList.deep() ? (asset: Asset) => assetLocation(folders, asset.parentId) : () => undefined;
  });

  /** The folder shown; `undefined`: the root. */
  private get folderId(): string | undefined {
    return this.spaceStore.assetFolderId() ?? undefined;
  }

  // Local Settings
  settingsStore = inject(LocalSettingsStore);

  /**
   * Uploads the item into the folder shown now: it may start after the user has moved on to another folder, and must
   * not land there.
   */
  private enqueue(item: File | AssetFileImport): void {
    const spaceId = this.spaceId();
    const folderId = this.folderId;
    if (item instanceof File) {
      this.uploads.add(item.name, item.size, progress => this.assetService.createFile(spaceId, folderId, item, progress));
    } else {
      this.uploads.add(`${item.name}${item.extension}`, 0, progress => this.assetService.importFile(spaceId, folderId, item, progress));
    }
  }

  onFileUpload(event: Event): void {
    if (event.target && event.target instanceof HTMLInputElement) {
      const target = event.target as HTMLInputElement;
      if (target.files && target.files.length > 0) {
        for (let idx = 0; idx < target.files.length; idx++) {
          const file = target.files[idx];
          this.enqueue(file);
        }
      }
    }
  }

  openUrlPrompt(): void {
    const urlStr = window.prompt('URL');
    // cancelled
    if (urlStr === null) {
      return;
    }
    // empty
    if (urlStr === '') {
      this.notificationService.error('URL is empty.');
      return;
    }
    // value is present
    if (!URL.canParse(urlStr)) {
      this.notificationService.error('Not a valid URL.');
      return;
    }
    const url = new URL(urlStr);
    const name = url.pathname.split('/').pop() || 'unknown';
    const extIdx = name.lastIndexOf('.');
    const asset: AssetFileImport = {
      url: urlStr,
      name: extIdx > 0 ? name.substring(0, extIdx) : name,
      extension: extIdx > 0 ? name.substring(extIdx) : '',
      source: urlStr,
    };
    this.enqueue(asset);
  }

  openUnsplashDialog() {
    this.dialog
      .open<UnsplashPhoto[], UnsplashAssetsSelectDialogContext>(UnsplashAssetsSelectDialogComponent, {
        context: {
          spaceId: this.spaceId(),
          multiple: true,
        },
        contentClass: DIALOG_WIDTH_FULL_SCREEN,
      })
      .closed$.pipe(
        take(1),
        filter(it => it !== undefined),
        map(it => it!),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: assets => {
          for (const asset of assets) {
            const afi: AssetFileImport = {
              url: asset.urls.raw,
              name: asset.slug,
              extension: '.jpg',
              alt: unsplashAlt(asset),
              source: asset.urls.raw,
            };
            this.enqueue(afi);
          }
        },
        error: () => {
          this.notificationService.error('Files can not be imported.');
        },
      });
  }

  openAddFolderDialog(): void {
    this.dialog
      .open<AssetFolderCreateForm>(AddFolderDialogComponent, {
        contentClass: DIALOG_WIDTH_SM,
      })
      .closed$.pipe(
        take(1),
        filter(it => it !== undefined),
        switchMap(it => this.assetService.createFolder(this.spaceId(), this.folderId, it!)),
      )
      .subscribe({
        next: () => {
          this.notificationService.success('Folder has been created.');
        },
        error: () => {
          this.notificationService.error('Folder can not be created.');
        },
      });
  }

  openEditDialog(element: Asset): void {
    if (element.kind === AssetKind.FILE) {
      this.openEditFileDialog(element);
    } else if (element.kind === AssetKind.FOLDER) {
      this.openEditFolderDialog(element);
    }
  }

  openEditFolderDialog(element: Asset): void {
    this.dialog
      .open<AssetFolderUpdateForm, EditFolderDialogContext>(EditFolderDialogComponent, {
        context: {
          asset: ObjectUtils.clone(element) as AssetFolder,
        },
        contentClass: DIALOG_WIDTH_SM,
      })
      .closed$.pipe(
        take(1),
        filter(it => it !== undefined),
        switchMap(it => this.assetService.update(this.spaceId(), element.id, { name: it.name })),
      )
      .subscribe({
        next: () => {
          this.notificationService.success('Folder has been updated.');
        },
        error: () => {
          this.notificationService.error('Folder can not be updated.');
        },
      });
  }

  openEditFileDialog(element: Asset): void {
    this.dialog
      .open<AssetFileUpdateForm, EditFileDialogContext>(EditFileDialogComponent, {
        context: {
          asset: ObjectUtils.clone(element) as AssetFile,
        },
        contentClass: DIALOG_WIDTH_SM,
      })
      .closed$.pipe(
        take(1),
        filter(it => it !== undefined),
        switchMap(it => this.assetService.update(this.spaceId(), element.id, { name: it.name, alt: it.alt || '' })),
      )
      .subscribe({
        next: () => {
          this.notificationService.success('File has been updated.');
        },
        error: () => {
          this.notificationService.error('File can not be updated.');
        },
      });
  }

  /** Asks first. One in use (a folder: with a file in use) is not deleted: the dialog says where instead. */
  openDeleteDialog(element: Asset): void {
    this.assetService
      .findUsage(this.spaceId(), element.id)
      // Without the usage, the delete is still offered; the server refuses it if the asset is in use.
      .pipe(catchError(() => of(undefined)))
      .subscribe(usage => {
        if (usage && isAssetInUse(usage)) this.openInUseDialog(element, usage);
        else this.confirmDelete(element);
      });
  }

  private openInUseDialog(asset: Asset, usage: AssetUsage): void {
    this.dialog
      .open<InUseDialogResult, InUseDialogContext>(InUseDialogComponent, {
        context: { asset, usage, locationOf: this.locationOf },
        contentClass: DIALOG_WIDTH_LG,
      })
      .closed$.pipe(
        take(1),
        filter(it => it !== undefined),
      )
      // The user came to delete it: so is the file, once nothing uses it. Then back to the folder, for its next file.
      .subscribe(fileId => this.openReplaceDialog(fileId!, true, asset.kind === AssetKind.FOLDER ? asset : undefined));
  }

  private readonly locationOf = (parentId: string | undefined): string => assetLocation(this.folderMap(), parentId);

  /**
   * Another file in the place of file `assetId` in every document: picks it, then says what changes, and asks. `remove`:
   * whether deleting the file afterwards is ticked. `folder`: the one being deleted, asked about again at the end.
   */
  openReplaceDialog(assetId: string, remove = false, folder?: Asset): void {
    const spaceId = this.spaceId();
    forkJoin({ file: this.assetService.findOne(spaceId, assetId), usage: this.assetService.findUsage(spaceId, assetId) }).subscribe({
      next: ({ file, usage }) => {
        if (file.kind !== AssetKind.FILE) return;
        if (isAssetInUse(usage)) this.pickReplacement(file, usage, remove, folder);
        else
          this.notificationService.info(`No document uses '${file.name}${file.extension}'`, {
            description: 'There is nothing to replace.',
          });
      },
      error: (err: unknown) => this.notificationService.error(apiErrorMessage(err, 'File can not be replaced.')),
    });
  }

  private pickReplacement(file: AssetFile, usage: AssetUsage, remove: boolean, folder?: Asset): void {
    const spaceId = this.spaceId();
    this.dialog
      .open<AssetFile[], AssetsSelectDialogContext>(AssetsSelectDialogComponent, {
        context: { spaceId, multiple: false, fileType: fileTypeOf(file.type), replaces: file },
        contentClass: DIALOG_WIDTH_FULL_SCREEN,
      })
      .closed$.pipe(
        take(1),
        filter(it => !!it?.length),
      )
      .subscribe(picked =>
        this.confirmReplace({ spaceId, file, replacement: picked![0], usage, remove, locationOf: this.locationOf }, folder),
      );
  }

  private confirmReplace(context: ReplaceDialogContext, folder?: Asset): void {
    const { spaceId, file, replacement } = context;
    this.dialog
      .open<ReplaceDialogResult, ReplaceDialogContext>(ReplaceDialogComponent, { context, contentClass: DIALOG_WIDTH_LG })
      .closed$.pipe(
        take(1),
        filter(it => it !== undefined),
        switchMap(it =>
          this.assetService.replace(spaceId, file.id, { replacementId: replacement.id, remove: it!.remove }).pipe(map(() => it!)),
        ),
      )
      .subscribe({
        next: ({ remove }) => {
          const name = `${file.name}${file.extension}`;
          this.notificationService.success(
            `'${name}' has been replaced by '${replacement.name}${replacement.extension}'${remove ? ' and deleted' : ''}.`,
          );
          if (folder) this.openDeleteDialog(folder);
        },
        error: (err: unknown) => this.notificationService.error(apiErrorMessage(err, 'File can not be replaced.')),
      });
  }

  private confirmDelete(element: Asset): void {
    const folder = element.kind === AssetKind.FOLDER;
    this.dialog
      .open<ConfirmationDialogResult, ConfirmationDialogContext>(ConfirmationDialogComponent, {
        context: {
          title: folder ? 'Delete Folder' : 'Delete Asset',
          content: folder
            ? `Are you sure about deleting Folder with name: ${element.name}.\n All sub folders and assets will be deleted.`
            : `Are you sure about deleting Asset with name: ${element.name}.`,
          variant: 'destructive',
        },
        contentClass: CONFIRMATION_DIALOG_CONTENT_CLASS,
      })
      .closed$.pipe(
        take(1),
        filter(it => it || false),
        switchMap(() => this.assetService.remove(this.spaceId(), element.id)),
      )
      .subscribe({
        next: () => {
          this.notificationService.success(`Asset '${element.name}' has been deleted.`);
        },
        error: (err: unknown) => {
          console.error(err);
          const message = `Asset '${element.name}' can not be deleted.`;
          // In use since the dialog asked: the server says where.
          const reason = err instanceof HttpErrorResponse && err.status === 409 ? serverReason(err) : undefined;
          if (reason) this.notificationService.error(message, { description: reason });
          else this.notificationService.error(message);
        },
      });
  }

  openMoveDialog(element: Asset) {
    this.dialog
      .open<MoveDialogResult, MoveDialogContext>(MoveDialogComponent, {
        context: {
          spaceId: this.spaceId(),
          asset: element,
        },
        contentClass: DIALOG_WIDTH_SM,
      })
      .closed$.pipe(
        take(1),
        filter(it => it !== undefined),
        switchMap(it => this.assetService.move(this.spaceId(), element.id, it!.parentId)),
      )
      .subscribe({
        next: () => {
          this.notificationService.success('Asset has been moved.');
        },
        error: (err: unknown) => {
          this.notificationService.error(apiErrorMessage(err, 'Asset can not be moved.'));
        },
      });
  }

  /** Whether a row's menu holds anything: a file can be downloaded by everyone, the rest changes the asset. */
  hasActions(element: Asset): boolean {
    return this.canWrite() || (element.kind === AssetKind.FILE && !element.missingFile);
  }

  onAssetSelect(element: Asset): void {
    if (element.kind === AssetKind.FILE && element.missingFile) {
      this.notificationService.warning(`'${element.name}' has no file`, {
        description: this.canWrite()
          ? 'It was imported from Firebase without it. Upload one from its menu.'
          : 'It was imported from Firebase without it. An editor of this space can upload one.',
      });
    } else if (element.kind === AssetKind.FILE && this.filePreview(element.type)) {
      this.dialog
        .open<void, ImagePreviewDialogContext>(ImagePreviewDialogComponent, {
          context: {
            spaceId: this.spaceId(),
            asset: element,
          },
          contentClass: DIALOG_WIDTH_IMAGE_PREVIEW,
        })
        .closed$.pipe(take(1))
        .subscribe();
    } else if (element.kind === AssetKind.FOLDER) {
      this.spaceStore.changeAssetFolder(element.id);
    }
  }

  /** A breadcrumb: a folder, or `null` for the root. */
  navigateToFolder(folderId: string | null) {
    if (folderId === this.spaceStore.assetFolderId()) return;
    this.spaceStore.changeAssetFolder(folderId);
  }

  fileIcon(type: string): string {
    return resolveFileIcon(type);
  }

  filePreview(type: string): boolean {
    return isPreviewableFileType(type);
  }

  /** The asset `Upload file` was chosen for, until the file picker answers. */
  private missingFileFor: Asset | undefined;

  /** Opens the file picker for an asset imported without its file. */
  chooseMissingFile(element: Asset, input: HTMLInputElement): void {
    this.missingFileFor = element;
    input.value = '';
    input.click();
  }

  /** Uploads the picked file into the asset (same id, so the contents using it keep working). */
  onMissingFileUpload(event: Event): void {
    const element = this.missingFileFor;
    const file = event.target instanceof HTMLInputElement ? event.target.files?.[0] : undefined;
    this.missingFileFor = undefined;
    if (!element || !file) return;
    this.assetService.uploadMissingFile(this.spaceId(), element.id, file).subscribe({
      next: () => this.notificationService.success(`The file of '${element.name}' has been uploaded.`),
      error: (err: unknown) => this.notificationService.error(apiErrorMessage(err, `The file of '${element.name}' can not be uploaded.`)),
    });
  }

  onDownload(element: Asset): void {
    if (element.kind !== AssetKind.FILE) return;
    window.open(`/api/app/spaces/${this.spaceId()}/assets/${element.id}/download`);
  }

  filesUpload(event: File[]) {
    event.forEach(file => {
      this.enqueue(file);
    });
  }

  onPaste(event: ClipboardEvent): void {
    if (!this.canWrite()) return;
    const clipboardData = event.clipboardData;
    if (!clipboardData) return;

    const files: File[] = [];

    for (let i = 0; i < clipboardData.items.length; i++) {
      const item = clipboardData.items[i];
      if (item.kind !== 'file') continue;
      const file = item.getAsFile();
      if (!file) continue;
      // Screenshots have no filename — generate one from the mime type and timestamp
      const namedFile = file.name ? file : new File([file], `paste-${Date.now()}.${file.type.split('/')[1] || 'bin'}`, { type: file.type });
      files.push(namedFile);
    }

    if (files.length > 0) {
      event.preventDefault();
      this.filesUpload(files);
    }
  }
}

/** The picker's filter for files of the same kind; `undefined` for a kind without one (a font): it shows every file. */
function fileTypeOf(type: string): AssetFileType | undefined {
  return Object.values(AssetFileType).find(it => ASSET_FILE_TYPE_MIME[it] && type.startsWith(ASSET_FILE_TYPE_MIME[it]));
}
