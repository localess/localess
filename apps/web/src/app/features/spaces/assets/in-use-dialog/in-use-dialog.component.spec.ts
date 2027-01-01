import { DIALOG_DATA } from '@angular/cdk/dialog';
import { TestBed } from '@angular/core/testing';
import { Asset, AssetKind, AssetUsage } from '@localess/shared';
import { BrnDialogRef } from '@spartan-ng/brain/dialog';
import { vi } from 'vitest';

import { InUseDialogComponent } from './in-use-dialog.component';

describe('Assets InUseDialogComponent', () => {
  function setup(asset: Partial<Asset>, usage: AssetUsage) {
    const close = vi.fn();
    const locationOf = (parentId: string | undefined) => (parentId ? '~/Photos' : '~');
    TestBed.configureTestingModule({
      providers: [
        { provide: DIALOG_DATA, useValue: { asset, usage, locationOf } },
        { provide: BrnDialogRef, useValue: { close, registerDescription: vi.fn(), unregisterDescription: vi.fn() } },
      ],
    });
    const fixture = TestBed.createComponent(InUseDialogComponent);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const clean = (it: Element) => it.textContent?.replace(/\s+/g, ' ').trim();
    return {
      close,
      press: (name: string) => element.querySelector<HTMLElement>(`[aria-label="${name}"]`)?.click(),
      pressLast: () => [...element.querySelectorAll('button')].at(-1)?.click(),
      text: clean(element) ?? '',
      boxes: [...element.querySelectorAll('.rounded-md')].map(clean),
      buttons: [...element.querySelectorAll('button')].map(clean),
    };
  }

  it('lists the documents that use a file, how many more, and the ones to publish again; offers Replace, no delete', () => {
    const first = ['a', 'b', 'c', 'd', 'e'].map(it => ({ name: it.toUpperCase(), fullSlug: `docs/${it}` }));
    const { text, boxes, buttons, close, pressLast } = setup(
      { id: 'a1', kind: AssetKind.FILE, name: 'hero', extension: '.png' },
      {
        documents: { count: 23, published: 1, first: [{ ...first[0], publishedOnly: true }, ...first.slice(1)] },
        files: { count: 1, first: [{ id: 'a1', name: 'hero', extension: '.png', type: 'image/png', documents: 23 }] },
      },
    );

    expect(text).toContain("hero.png can't be deleted");
    expect(boxes).toEqual([
      expect.stringMatching(
        /^Documents 23 ?A \(docs\/a\) ?Only the published version uses it: publish the document again, or unpublish it\. ?B \(docs\/b\).*E \(docs\/e\) ?and 18 more$/,
      ),
    ]);
    expect(buttons).toEqual(['Close', 'Replace…']);
    pressLast();
    expect(close).toHaveBeenCalledWith('a1');
  });

  it('lists the files in use of a folder, with where they are and a Replace each, before the documents', () => {
    const files = [
      { id: 'a1', name: 'a', extension: '.png', type: 'image/png', parentId: 'f1', documents: 1 },
      { id: 'a2', name: 'b', extension: '', type: 'image/png', documents: 2 },
    ];
    const { text, boxes, close, press } = setup(
      { kind: AssetKind.FOLDER, name: 'Photos' },
      {
        documents: { count: 1, published: 1, first: [{ name: 'Home', fullSlug: 'home', publishedOnly: true }] },
        files: { count: 7, first: files },
      },
    );

    expect(text).toContain("Photos can't be deleted");
    expect(text).toContain('Replace the files in use, or move them to another folder. Then delete the folder.');
    expect(boxes).toEqual([
      expect.stringMatching(/^Files in use 7 ?a\.png \(~\/Photos\) · 1 document ?Replace… ?b \(~\) · 2 documents ?Replace… ?and 5 more$/),
      expect.stringMatching(
        /^Documents 1 ?Home \(home\) ?Only the published version uses a file: publish the document again, or unpublish it\.$/,
      ),
    ]);
    press('Replace b…');
    expect(close).toHaveBeenCalledWith('a2');
  });
});
