import { DIALOG_DATA } from '@angular/cdk/dialog';
import { TestBed } from '@angular/core/testing';
import { AssetFile, AssetKind } from '@localess/shared';
import { BrnDialogRef } from '@spartan-ng/brain/dialog';
import { vi } from 'vitest';

import { ReplaceDialogComponent } from './replace-dialog.component';

describe('Assets ReplaceDialogComponent', () => {
  const file = (id: string, name: string, overrides: Partial<AssetFile> = {}) =>
    ({ id, kind: AssetKind.FILE, name, extension: '.png', type: 'image/png', ...overrides }) as AssetFile;

  function setup(count: number, published: number, remove = false, overrides: Partial<AssetFile> = {}) {
    const close = vi.fn();
    const first = [
      { name: 'Home', fullSlug: 'home', ...(published ? { published: true as const } : {}) },
      { name: 'News', fullSlug: 'news' },
    ].slice(0, count);
    const context = {
      spaceId: 's1',
      file: file('a1', 'hero', { parentId: 'f1', metadata: { width: 1600, height: 900 }, ...overrides }),
      replacement: file('a2', 'summer', overrides),
      usage: { documents: { count, published, first }, files: { count: 1, first: [] } },
      remove,
      locationOf: (parentId: string | undefined) => (parentId ? '~/Photos' : '~'),
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: DIALOG_DATA, useValue: context },
        { provide: BrnDialogRef, useValue: { close, registerDescription: vi.fn(), unregisterDescription: vi.fn() } },
      ],
    });
    const fixture = TestBed.createComponent(ReplaceDialogComponent);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const clean = (it: Element | null | undefined) => it?.textContent?.replace(/\s+/g, ' ').trim();
    return {
      close,
      text: clean(element) ?? '',
      files: [...element.querySelectorAll('figure')].map(clean),
      images: [...element.querySelectorAll('img')].map(it => it.getAttribute('src')),
      documents: [...element.querySelectorAll('li')].map(clean),
      checkbox: element.querySelector<HTMLElement>('[role="checkbox"]')!,
      submit: [...element.querySelectorAll('button')].at(-1)!,
    };
  }

  it('shows both files, the documents, which are online, and what visitors see at once', () => {
    const { text, files, images, documents, submit } = setup(7, 5);

    expect(text).toContain('Replace hero.png');
    expect(text).toContain('7 documents will use the new file, in every language.');
    expect(files).toEqual(['hero.png~/Photos · 1600 × 900', 'summer.png~']);
    expect(images).toEqual(['/api/app/spaces/s1/assets/a1/thumbnail', '/api/app/spaces/s1/assets/a2/thumbnail']);
    expect(documents).toEqual(['Home (home)Online', 'News (news)', 'and 5 more']);
    expect(text).toContain('5 of them are online: visitors see the new file at once, without a publish.');
    expect(submit.textContent).toContain('Replace in 7 documents');
  });

  it('says it right for one document, all of them, one of many and none', () => {
    for (const [count, published, expected] of [
      [1, 1, 'It is online: visitors'],
      [1, 0, 'It is not online.'],
      [2, 2, 'All of them are online: visitors'],
      [2, 1, 'One of them is online: visitors'],
      [2, 0, 'None of them is online.'],
    ] as const) {
      expect(setup(count, published).text).toContain(expected);
      TestBed.resetTestingModule();
    }
  });

  it('answers whether to delete the file, ticked as the context says', () => {
    const ticked = setup(1, 0, true);
    ticked.submit.click();
    expect(ticked.close).toHaveBeenCalledExactlyOnceWith({ remove: true });
    TestBed.resetTestingModule();

    const unticked = setup(1, 0);
    unticked.checkbox.click();
    unticked.submit.click();
    expect(unticked.close).toHaveBeenCalledExactlyOnceWith({ remove: true });
  });

  it('shows an icon for a file without a picture', () => {
    expect(setup(1, 0, false, { type: 'application/pdf', extension: '.pdf' }).images).toEqual([]);
  });
});
