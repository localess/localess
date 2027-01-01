import { HttpErrorResponse, HttpParams } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { HlmDialogService } from '@spartan-ng/helm/dialog';
import { Asset, AssetFile, AssetFolder, AssetKind, AssetUsage, UserRole } from '@localess/shared';
import { AssetService } from '@core/services/asset.service';
import { NotificationService } from '@core/services/notification.service';
import { UnsplashService } from '@core/services/unsplash.service';
import { SpaceStore } from '@core/stores/space.store';
import { signal } from '@angular/core';
import { of, Subject, throwError } from 'rxjs';
import { type Mock, vi } from 'vitest';

import { ConfirmationDialogComponent } from '@shared/components/confirmation-dialog';

import { AssetsSelectDialogComponent } from '../contents/shared/assets-select-dialog';
import { AssetsComponent } from './assets.component';
import { InUseDialogComponent, InUseDialogContext } from './in-use-dialog';
import { ReplaceDialogComponent } from './replace-dialog';

const NOT_USED: AssetUsage = { documents: { count: 0, published: 0, first: [] }, files: { count: 0, first: [] } };

function file(overrides: Partial<AssetFile> = {}): AssetFile {
  return { id: 'a1', kind: AssetKind.FILE, name: 'photo', type: 'image/png', size: 10, ...overrides } as AssetFile;
}

function folder(overrides: Partial<AssetFolder> = {}): AssetFolder {
  return { id: 'f1', kind: AssetKind.FOLDER, name: 'Images', ...overrides } as AssetFolder;
}

/** Lets the page's resource take the answer (it resolves through a promise), then runs the effects. */
const settle = async () => {
  TestBed.tick();
  await new Promise(resolve => setTimeout(resolve));
  TestBed.tick();
};

describe('AssetsComponent', () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  function setup(folderId: string | null = null, role: UserRole = 'editor') {
    const findAll = vi.fn().mockReturnValue(of({ items: [], page: 0, size: 20, total: 0 }));
    const createFile = vi.fn().mockReturnValue(of({ id: 'new-file' }));
    const importFile = vi.fn().mockReturnValue(of({ id: 'new-file' }));
    const createFolder = vi.fn().mockReturnValue(of(undefined));
    const update = vi.fn().mockReturnValue(of({}));
    const remove = vi.fn().mockReturnValue(of(undefined));
    const findUsage = vi.fn().mockReturnValue(of(NOT_USED));
    const move = vi.fn().mockReturnValue(of(undefined));
    const findOne = vi.fn().mockReturnValue(of(file({ id: 'a1', name: 'photo', extension: '.png' })));
    const replace = vi.fn().mockReturnValue(of(undefined));
    const info = vi.fn();
    const uploadMissingFile = vi.fn().mockReturnValue(of({ id: 'a1' }));
    const success = vi.fn();
    const error = vi.fn();
    const warning = vi.fn();
    const open = vi.fn();
    const changeAssetFolder = vi.fn();
    const assetFolderId = signal<string | null>(folderId);
    const assetFolders = signal([
      { id: 'f1', name: 'Images' },
      { id: 'f2', name: '2026', parentId: 'f1' },
    ]);

    TestBed.overrideComponent(AssetsComponent, { set: { template: '<ll-paginator [length]="0" />' } });
    TestBed.configureTestingModule({
      providers: [
        {
          provide: AssetService,
          useValue: {
            findAll,
            createFile,
            importFile,
            createFolder,
            update,
            remove,
            move,
            findOne,
            replace,
            findUsage,
            uploadMissingFile,
          },
        },
        { provide: NotificationService, useValue: { success, error, warning, info } },
        { provide: HlmDialogService, useValue: { open } },
        { provide: UnsplashService, useValue: { enabled: () => false } },
        { provide: SpaceStore, useValue: { role: signal(role), assetFolderId, changeAssetFolder, assetFolders } },
      ],
    });
    const fixture = TestBed.createComponent(AssetsComponent);
    fixture.componentRef.setInput('spaceId', 'space-1');
    fixture.detectChanges();
    return {
      component: fixture.componentInstance,
      findAll,
      createFile,
      importFile,
      createFolder,
      update,
      remove,
      findUsage,
      findOne,
      replace,
      info,
      move,
      success,
      error,
      warning,
      uploadMissingFile,
      open,
      changeAssetFolder,
      assetFolderId,
    };
  }

  /** The query of the last page read. */
  const lastQuery = (findAll: Mock) => (findAll.mock.calls.at(-1)![1] as HttpParams).toString();

  it('loads the root page on init', async () => {
    const { component, findAll } = setup();
    await settle();

    expect(findAll).toHaveBeenCalledTimes(1);
    expect(findAll).toHaveBeenCalledWith('space-1', expect.any(HttpParams));
    expect(lastQuery(findAll)).toBe('page=0&size=20');
    expect(component.page.loading()).toBe(false);
  });

  it('asks once for a folder opened, from its first page (never for the folder left)', async () => {
    const { component, findAll, assetFolderId } = setup();
    await settle();
    component.assetList.list.page.set(2);
    await settle();
    findAll.mockClear();

    assetFolderId.set('f1');
    await settle();

    expect(findAll).toHaveBeenCalledTimes(1);
    expect(lastQuery(findAll)).toBe('page=0&size=20&parentId=f1');
  });

  it('loads the page of the current folder', () => {
    const { findAll } = setup('f2');

    expect(lastQuery(findAll)).toBe('page=0&size=20&parentId=f2');
  });

  it('pages, sorts, searches and widens the scope on the server, from the first page again', () => {
    const { component, findAll } = setup('f2');
    component.assetList.list.page.set(2);
    TestBed.tick();
    expect(lastQuery(findAll)).toBe('page=2&size=20&parentId=f2');

    component.assetList.onSortChange({ active: 'size', direction: 'desc' });
    TestBed.tick();
    expect(lastQuery(findAll)).toBe('page=0&size=20&sort=size&direction=desc&parentId=f2');

    component.assetList.onFilterChange({ search: ' logo ', scope: 'deep' });
    TestBed.tick();
    expect(lastQuery(findAll)).toBe('page=0&size=20&sort=size&direction=desc&search=logo&deep=true&parentId=f2');
  });

  it('shows where each asset is only for a list from several folders', () => {
    const { component } = setup('f1');
    const photo = { id: 'a1', kind: AssetKind.FILE, name: 'photo', parentId: 'f2' } as Asset;
    expect(component.location()(photo)).toBeUndefined();

    component.assetList.onFilterChange({ search: '', scope: 'deep' });
    expect(component.location()(photo)).toBe('~/Images/2026');
    expect(component.location()({ ...photo, parentId: undefined })).toBe('~');
  });

  describe('onFileUpload', () => {
    const pick = (component: AssetsComponent, ...files: File[]) => {
      const input = document.createElement('input');
      input.type = 'file';
      Object.defineProperty(input, 'files', { value: files });
      component.onFileUpload({ target: input } as unknown as Event);
    };

    it('uploads a selected file, telling the queue its progress', () => {
      const { component, createFile } = setup();
      const uploadedFile = new File(['data'], 'photo.png');

      pick(component, uploadedFile);

      expect(createFile).toHaveBeenCalledWith('space-1', undefined, uploadedFile, expect.any(Function));
      expect(component.uploads.items()).toEqual([]);
    });

    it('reports a failed file, keeps it listed and keeps uploading the rest of the batch and later picks', () => {
      const { component, createFile, error } = setup();
      const [first, broken, third, later] = ['a.png', 'b.png', 'c.png', 'd.png'].map(name => new File(['data'], name));
      createFile.mockImplementation((_space: string, _path: string, file: File) =>
        file === broken ? throwError(() => new HttpErrorResponse({ status: 413 })) : of({ id: file.name }),
      );

      pick(component, first, broken, third);
      expect(createFile.mock.calls.map(([, , file]) => file)).toEqual([first, broken, third]);
      expect(error).toHaveBeenCalledExactlyOnceWith('b.png could not be uploaded: the file is too large.');
      expect(component.uploads.items().map(it => [it.name, it.status])).toEqual([['b.png', 'error']]);

      pick(component, later);
      expect(createFile).toHaveBeenLastCalledWith('space-1', undefined, later, expect.any(Function));
      expect(component.uploads.items().map(it => it.name)).toEqual(['b.png']);
    });

    it('uploads three at a time', () => {
      const { component, createFile } = setup();
      const requests = [new Subject<unknown>(), new Subject<unknown>(), new Subject<unknown>(), new Subject<unknown>()];
      requests.forEach(it => createFile.mockReturnValueOnce(it));

      pick(component, ...['a.png', 'b.png', 'c.png', 'd.png'].map(name => new File(['data'], name)));
      expect(createFile).toHaveBeenCalledTimes(3);
      expect(component.uploads.items().map(it => it.status)).toEqual(['uploading', 'uploading', 'uploading', 'waiting']);

      requests[1].next({ id: 'b' });
      requests[1].complete();
      expect(createFile).toHaveBeenCalledTimes(4);
    });

    it('uploads into the folder shown when the file was picked, even when it starts after a folder change', () => {
      const { component, createFile, assetFolderId } = setup('f1');
      const requests = [new Subject<unknown>(), new Subject<unknown>(), new Subject<unknown>()];
      requests.forEach(it => createFile.mockReturnValueOnce(it));
      const last = new File(['data'], 'd.png');

      pick(component, ...['a.png', 'b.png', 'c.png'].map(name => new File(['data'], name)), last);
      assetFolderId.set('f2');
      requests[0].next({ id: 'a' });
      requests[0].complete();

      expect(createFile).toHaveBeenLastCalledWith('space-1', 'f1', last, expect.any(Function));
    });
  });

  describe('openUrlPrompt', () => {
    it('does nothing when the prompt is cancelled', () => {
      const { component, error } = setup();
      vi.stubGlobal('prompt', vi.fn().mockReturnValue(null));

      component.openUrlPrompt();

      expect(error).not.toHaveBeenCalled();
      expect(component.uploads.items()).toEqual([]);
    });

    it('shows an error for an empty url', () => {
      const { component, error } = setup();
      vi.stubGlobal('prompt', vi.fn().mockReturnValue(''));

      component.openUrlPrompt();

      expect(error).toHaveBeenCalledWith('URL is empty.');
    });

    it('shows an error for an invalid url', () => {
      const { component, error } = setup();
      vi.stubGlobal('prompt', vi.fn().mockReturnValue('not-a-url'));

      component.openUrlPrompt();

      expect(error).toHaveBeenCalledWith('Not a valid URL.');
    });

    it('queues an import for a valid url, splitting the name and extension', () => {
      const { component, importFile } = setup();
      vi.stubGlobal('prompt', vi.fn().mockReturnValue('https://example.com/path/photo.png'));

      component.openUrlPrompt();

      expect(importFile).toHaveBeenCalledWith(
        'space-1',
        undefined,
        {
          url: 'https://example.com/path/photo.png',
          name: 'photo',
          extension: '.png',
          source: 'https://example.com/path/photo.png',
        },
        expect.any(Function),
      );
    });
  });

  describe('openAddFolderDialog', () => {
    it('creates the folder and notifies success when confirmed', () => {
      const { component, open, createFolder, success } = setup();
      open.mockReturnValue({ closed$: of({ name: 'Images' }) });

      component.openAddFolderDialog();

      expect(createFolder).toHaveBeenCalledWith('space-1', undefined, { name: 'Images' });
      expect(success).toHaveBeenCalledWith('Folder has been created.');
    });

    it('notifies an error on failure', () => {
      const { component, open, createFolder, error } = setup();
      createFolder.mockReturnValue(throwError(() => new Error('boom')));
      open.mockReturnValue({ closed$: of({ name: 'Images' }) });

      component.openAddFolderDialog();

      expect(error).toHaveBeenCalledWith('Folder can not be created.');
    });
  });

  describe('openEditDialog', () => {
    it('routes files to openEditFileDialog', () => {
      const { component, open, update, success } = setup();
      open.mockReturnValue({ closed$: of({ name: 'renamed' }) });

      component.openEditDialog(file({ id: 'a1' }));

      expect(update).toHaveBeenCalledWith('space-1', 'a1', { name: 'renamed', alt: '' });
      expect(success).toHaveBeenCalledWith('File has been updated.');
    });

    it('routes folders to openEditFolderDialog', () => {
      const { component, open, update, success } = setup();
      open.mockReturnValue({ closed$: of({ name: 'renamed' }) });

      component.openEditDialog(folder({ id: 'f1' }));

      expect(update).toHaveBeenCalledWith('space-1', 'f1', { name: 'renamed' });
      expect(success).toHaveBeenCalledWith('Folder has been updated.');
    });
  });

  describe('openDeleteDialog', () => {
    it('deletes and notifies success when confirmed', () => {
      const { component, open, remove, success } = setup();
      open.mockReturnValue({ closed$: of(true) });

      component.openDeleteDialog(file({ id: 'a1', name: 'photo' }));

      expect(remove).toHaveBeenCalledWith('space-1', 'a1');
      expect(success).toHaveBeenCalledWith("Asset 'photo' has been deleted.");
    });

    const used: AssetUsage = {
      documents: { count: 1, published: 0, first: [{ name: 'Home', fullSlug: 'home' }] },
      files: { count: 1, first: [{ id: 'a1', name: 'photo', extension: '.png', type: 'image/png', parentId: 'f2', documents: 1 }] },
    };

    it('says where one in use is used, and deletes nothing', () => {
      const { component, open, findUsage, remove } = setup();
      open.mockReturnValue({ closed$: of(undefined) });
      findUsage.mockReturnValue(of(used));
      const asset = file({ id: 'a1', name: 'photo' });

      component.openDeleteDialog(asset);

      expect(findUsage).toHaveBeenCalledWith('space-1', 'a1');
      expect(open).toHaveBeenCalledTimes(1);
      expect(open.mock.calls[0][0]).toBe(InUseDialogComponent);
      const { context } = open.mock.calls[0][1] as { context: InUseDialogContext };
      expect(context).toMatchObject({ asset, usage: used });
      expect(context.locationOf('f2')).toBe('~/Images/2026');
      expect(remove).not.toHaveBeenCalled();
    });

    it('asks as usual when the usage cannot be loaded, and shows why the server refused', () => {
      const { component, open, findUsage, remove, error } = setup();
      findUsage.mockReturnValue(throwError(() => new Error('offline')));
      open.mockReturnValue({ closed$: of(true) });
      const message = "Asset 'photo.png' is in use by 1 document: Home (home)";
      remove.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 409, error: { message } })));

      component.openDeleteDialog(file({ id: 'a1', name: 'photo' }));

      expect(open.mock.calls[0][0]).toBe(ConfirmationDialogComponent);
      expect(error).toHaveBeenCalledExactlyOnceWith("Asset 'photo' can not be deleted.", { description: message });
    });

    it('does not delete when cancelled', () => {
      const { component, open, remove } = setup();
      open.mockReturnValue({ closed$: of(undefined) });

      component.openDeleteDialog(file({ id: 'a1' }));

      expect(remove).not.toHaveBeenCalled();
    });
  });

  describe('openReplaceDialog', () => {
    const inUse: AssetUsage = {
      documents: { count: 2, published: 1, first: [{ name: 'Home', fullSlug: 'home', published: true }] },
      files: { count: 1, first: [{ id: 'a1', name: 'photo', extension: '.png', type: 'image/png', documents: 2 }] },
    };
    const beach = file({ id: 'a2', name: 'beach', extension: '.jpg', type: 'image/jpeg' });
    const answers = (open: Mock, ...results: unknown[]) => results.forEach(it => open.mockReturnValueOnce({ closed$: of(it) }));

    it('picks a file of the same kind, confirms with where it is used, and replaces it', () => {
      const { component, open, findUsage, replace, success } = setup();
      findUsage.mockReturnValue(of(inUse));
      answers(open, [beach], { remove: false });

      component.openReplaceDialog('a1');

      const old = expect.objectContaining({ id: 'a1', name: 'photo' });
      expect(open.mock.calls.map(it => it[0])).toEqual([AssetsSelectDialogComponent, ReplaceDialogComponent]);
      expect(open.mock.calls[0][1].context).toEqual({ spaceId: 'space-1', multiple: false, fileType: 'image', replaces: old });
      expect(open.mock.calls[1][1].context).toMatchObject({ file: old, replacement: beach, usage: inUse, remove: false });
      expect(replace).toHaveBeenCalledExactlyOnceWith('space-1', 'a1', { replacementId: 'a2', remove: false });
      expect(success).toHaveBeenCalledExactlyOnceWith("'photo.png' has been replaced by 'beach.jpg'.");
    });

    it('from a refused delete: deleting it afterwards is ticked', () => {
      const { component, open, findUsage, replace, success } = setup();
      findUsage.mockReturnValue(of(inUse));
      answers(open, 'a1', [beach], { remove: true });

      component.openDeleteDialog(file({ id: 'a1' }));

      expect(open.mock.calls[2][1].context.remove).toBe(true);
      expect(replace).toHaveBeenCalledWith('space-1', 'a1', { replacementId: 'a2', remove: true });
      expect(success).toHaveBeenCalledWith("'photo.png' has been replaced by 'beach.jpg' and deleted.");
    });

    it('from a refused delete of a folder: asks about the folder again afterwards', () => {
      const { component, open, findUsage } = setup();
      findUsage.mockReturnValueOnce(of(inUse)).mockReturnValueOnce(of(inUse));
      answers(open, 'a1', [beach], { remove: true }, undefined);

      component.openDeleteDialog(folder({ id: 'f1' }));

      expect(findUsage.mock.calls.map(it => it[1])).toEqual(['f1', 'a1', 'f1']);
      expect(open.mock.calls.at(-1)![0]).toBe(ConfirmationDialogComponent);
    });

    it('changes nothing when closed at either step, and says so when no document uses it', () => {
      const { component, open, findUsage, replace, info } = setup();
      findUsage.mockReturnValue(of(inUse));
      answers(open, undefined, [beach], undefined);
      component.openReplaceDialog('a1');
      component.openReplaceDialog('a1');
      expect(open).toHaveBeenCalledTimes(3);

      findUsage.mockReturnValue(of(NOT_USED));
      component.openReplaceDialog('a1');
      expect(open).toHaveBeenCalledTimes(3);
      expect(info).toHaveBeenCalledWith("No document uses 'photo.png'", { description: 'There is nothing to replace.' });
      expect(replace).not.toHaveBeenCalled();
    });

    it("shows the server's reason when refused", () => {
      const { component, open, findUsage, replace, error } = setup();
      findUsage.mockReturnValue(of(inUse));
      answers(open, [beach], { remove: false });
      replace.mockReturnValue(
        throwError(() => new HttpErrorResponse({ status: 400, error: { message: 'No such file to replace it with' } })),
      );

      component.openReplaceDialog('a1');

      expect(error).toHaveBeenCalledWith('File can not be replaced: No such file to replace it with');
    });
  });

  describe('openMoveDialog', () => {
    it('moves and notifies success when confirmed', () => {
      const { component, open, move, success } = setup();
      open.mockReturnValue({ closed$: of({ parentId: 'f1' }) });
      const element = file({ id: 'a1' });

      component.openMoveDialog(element);

      expect(open.mock.calls[0][1].context).toEqual({ spaceId: 'space-1', asset: element });
      expect(move).toHaveBeenCalledWith('space-1', 'a1', 'f1');
      expect(success).toHaveBeenCalledWith('Asset has been moved.');
    });
  });

  describe('onAssetSelect', () => {
    it('navigates into a selected folder', () => {
      const { component, changeAssetFolder } = setup();

      component.onAssetSelect(folder({ id: 'f1', name: 'Images' }));

      expect(changeAssetFolder).toHaveBeenCalledWith('f1');
    });

    it('opens the preview dialog for a previewable file', () => {
      const { component, open } = setup();
      open.mockReturnValue({ closed$: of(undefined) });

      component.onAssetSelect(file({ id: 'a1', type: 'image/png' }));

      expect(open).toHaveBeenCalled();
    });

    it('says a file imported without its file has none, instead of previewing it', () => {
      const { component, open, warning } = setup();

      component.onAssetSelect(file({ id: 'a1', type: 'video/quicktime', missingFile: true }));

      expect(open).not.toHaveBeenCalled();
      expect(warning).toHaveBeenCalledWith("'photo' has no file", expect.anything());
    });

    it('tells a viewer, who cannot upload one, who can', () => {
      const { component, warning } = setup(null, 'viewer');

      component.onAssetSelect(file({ missingFile: true }));

      expect(warning).toHaveBeenCalledWith("'photo' has no file", {
        description: 'It was imported from Firebase without it. An editor of this space can upload one.',
      });
    });

    it('does nothing for a non-previewable file', () => {
      const { component, open } = setup();

      component.onAssetSelect(file({ id: 'a1', type: 'application/pdf' }));

      expect(open).not.toHaveBeenCalled();
    });
  });

  describe('a file imported without its file', () => {
    const picked = (files: File[]) => {
      const input = document.createElement('input');
      input.type = 'file';
      Object.defineProperty(input, 'files', { value: files });
      return input;
    };

    it('opens the file picker, then uploads the picked file into the asset and says so', () => {
      const { component, uploadMissingFile, success } = setup();
      const input = picked([new File(['bytes'], 'recording.mp4', { type: 'video/mp4' })]);
      const click = vi.spyOn(input, 'click').mockImplementation(() => undefined);

      component.chooseMissingFile(file({ id: 'a1', name: 'recording', missingFile: true }), input);
      expect(click).toHaveBeenCalled();
      component.onMissingFileUpload({ target: input } as unknown as Event);

      expect(uploadMissingFile).toHaveBeenCalledWith('space-1', 'a1', expect.objectContaining({ name: 'recording.mp4' }));
      expect(success).toHaveBeenCalledWith("The file of 'recording' has been uploaded.");
    });

    it('says why the upload was refused', () => {
      const { component, uploadMissingFile, error } = setup();
      uploadMissingFile.mockReturnValue(
        throwError(() => new HttpErrorResponse({ status: 409, error: { message: 'Only a file asset without its file takes one' } })),
      );
      const input = picked([new File(['bytes'], 'recording.mp4')]);
      vi.spyOn(input, 'click').mockImplementation(() => undefined);

      component.chooseMissingFile(file({ id: 'a1', name: 'recording', missingFile: true }), input);
      component.onMissingFileUpload({ target: input } as unknown as Event);

      expect(error).toHaveBeenCalledWith("The file of 'recording' can not be uploaded: Only a file asset without its file takes one");
    });

    it('does nothing when the picker is cancelled', () => {
      const { component, uploadMissingFile } = setup();
      const input = picked([]);
      vi.spyOn(input, 'click').mockImplementation(() => undefined);

      component.chooseMissingFile(file({ missingFile: true }), input);
      component.onMissingFileUpload({ target: input } as unknown as Event);

      expect(uploadMissingFile).not.toHaveBeenCalled();
    });
  });

  describe('breadcrumbs', () => {
    it('are built from the folder map, and navigate by folder id', () => {
      const { component, changeAssetFolder } = setup('f2');
      expect(component.trail().map(it => it.name)).toEqual(['Images', '2026']);

      component.navigateToFolder('f1');
      expect(changeAssetFolder).toHaveBeenCalledWith('f1');
      component.navigateToFolder(null);
      expect(changeAssetFolder).toHaveBeenLastCalledWith(null);
    });
  });

  describe('fileIcon / filePreview', () => {
    it('returns the audio icon for audio types', () => {
      const { component } = setup();
      expect(component.fileIcon('audio/mpeg')).toBeTruthy();
    });

    it('returns the fallback icon for unrecognized types', () => {
      const { component } = setup();
      expect(component.fileIcon('application/octet-stream')).toBeTruthy();
    });

    it('previews images and videos only', () => {
      const { component } = setup();
      expect(component.filePreview('image/png')).toBe(true);
      expect(component.filePreview('video/mp4')).toBe(true);
      expect(component.filePreview('application/pdf')).toBe(false);
    });
  });

  describe('onDownload', () => {
    it('opens the download url for a file', () => {
      const { component } = setup();
      const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

      component.onDownload(file({ id: 'a1' }));

      expect(openSpy).toHaveBeenCalledWith('/api/app/spaces/space-1/assets/a1/download');
      openSpy.mockRestore();
    });

    it('does nothing for a folder', () => {
      const { component } = setup();
      const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

      component.onDownload(folder({ id: 'f1' }));

      expect(openSpy).not.toHaveBeenCalled();
      openSpy.mockRestore();
    });
  });

  it('hasActions(): everything for an editor, only a file to download for a viewer', () => {
    const rows = [file(), file({ missingFile: true }), folder()];
    const editor = setup().component;
    expect(rows.map(it => editor.hasActions(it))).toEqual([true, true, true]);
    TestBed.resetTestingModule();

    const viewer = setup(null, 'viewer').component;
    expect(rows.map(it => viewer.hasActions(it))).toEqual([true, false, false]);
  });

  describe('onPaste', () => {
    function clipboardEvent(items: Array<{ kind: string; file: File | null }>): ClipboardEvent {
      return {
        clipboardData: {
          items: items.map(it => ({ kind: it.kind, getAsFile: () => it.file })),
        },
        preventDefault: vi.fn(),
      } as unknown as ClipboardEvent;
    }

    it('uploads pasted files and prevents the default paste action', () => {
      const { component, createFile } = setup();
      const pastedFile = new File(['data'], 'clip.png', { type: 'image/png' });
      const event = clipboardEvent([{ kind: 'file', file: pastedFile }]);

      component.onPaste(event);

      expect(event.preventDefault).toHaveBeenCalled();
      expect(createFile).toHaveBeenCalledWith('space-1', undefined, pastedFile, expect.any(Function));
    });

    it('uploads nothing for a viewer', () => {
      const { component, createFile } = setup(null, 'viewer');
      const event = clipboardEvent([{ kind: 'file', file: new File(['data'], 'clip.png', { type: 'image/png' }) }]);

      component.onPaste(event);

      expect(createFile).not.toHaveBeenCalled();
    });

    it('generates a filename for a nameless pasted screenshot', () => {
      const { component, createFile } = setup();
      const pastedFile = new File(['data'], '', { type: 'image/png' });
      const event = clipboardEvent([{ kind: 'file', file: pastedFile }]);

      component.onPaste(event);

      const [, , namedFile] = createFile.mock.calls[0];
      expect(namedFile.name).toMatch(/^paste-\d+\.png$/);
    });

    it('ignores non-file clipboard items and does nothing when there are no files', () => {
      const { component, createFile } = setup();
      const event = clipboardEvent([{ kind: 'string', file: null }]);

      component.onPaste(event);

      expect(event.preventDefault).not.toHaveBeenCalled();
      expect(createFile).not.toHaveBeenCalled();
    });

    it('does nothing when there is no clipboard data', () => {
      const { component, createFile } = setup();

      component.onPaste({ clipboardData: null } as unknown as ClipboardEvent);

      expect(createFile).not.toHaveBeenCalled();
    });
  });
});
