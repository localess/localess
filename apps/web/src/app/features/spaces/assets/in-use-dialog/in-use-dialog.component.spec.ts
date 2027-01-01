import { DIALOG_DATA } from '@angular/cdk/dialog';
import { TestBed } from '@angular/core/testing';
import { Asset, AssetKind, AssetUsage } from '@localess/shared';
import { BrnDialogRef } from '@spartan-ng/brain/dialog';
import { vi } from 'vitest';

import { InUseDialogComponent } from './in-use-dialog.component';

describe('Assets InUseDialogComponent', () => {
  function setup(asset: Partial<Asset>, usage: AssetUsage) {
    const locationOf = (parentId: string | undefined) => (parentId ? '~/Photos' : '~');
    TestBed.configureTestingModule({
      providers: [
        { provide: DIALOG_DATA, useValue: { asset, usage, locationOf } },
        { provide: BrnDialogRef, useValue: { close: vi.fn(), registerDescription: vi.fn(), unregisterDescription: vi.fn() } },
      ],
    });
    const fixture = TestBed.createComponent(InUseDialogComponent);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const clean = (it: Element) => it.textContent?.replace(/\s+/g, ' ').trim();
    return {
      text: clean(element) ?? '',
      boxes: [...element.querySelectorAll('.rounded-md')].map(clean),
      buttons: [...element.querySelectorAll('button')].map(clean),
    };
  }

  it('lists the documents that use a file, how many more, and the ones to publish again; offers no delete', () => {
    const first = ['a', 'b', 'c', 'd', 'e'].map(it => ({ name: it.toUpperCase(), fullSlug: `docs/${it}` }));
    const { text, boxes, buttons } = setup(
      { kind: AssetKind.FILE, name: 'hero', extension: '.png' },
      {
        documents: { count: 23, first: [{ ...first[0], publishedOnly: true }, ...first.slice(1)] },
        files: { count: 1, first: [{ name: 'hero', extension: '.png', documents: 23 }] },
      },
    );

    expect(text).toContain("hero.png can't be deleted");
    expect(boxes).toEqual([
      expect.stringMatching(
        /^Documents 23 ?A \(docs\/a\) ?Only the published version uses it: publish the document again, or unpublish it\. ?B \(docs\/b\).*E \(docs\/e\) ?and 18 more$/,
      ),
    ]);
    expect(buttons).toEqual(['Close']);
  });

  it('lists the files in use of a folder, with where they are, before the documents', () => {
    const files = [
      { name: 'a', extension: '.png', parentId: 'f1', documents: 1 },
      { name: 'b', extension: '', documents: 1 },
    ];
    const { text, boxes } = setup(
      { kind: AssetKind.FOLDER, name: 'Photos' },
      { documents: { count: 1, first: [{ name: 'Home', fullSlug: 'home', publishedOnly: true }] }, files: { count: 7, first: files } },
    );

    expect(text).toContain("Photos can't be deleted");
    expect(text).toContain('Move the files in use to another folder');
    expect(boxes).toEqual([
      expect.stringMatching(/^Files in use 7 ?a\.png \(~\/Photos\) ?b \(~\) ?and 5 more$/),
      expect.stringMatching(
        /^Documents 1 ?Home \(home\) ?Only the published version uses a file: publish the document again, or unpublish it\.$/,
      ),
    ]);
  });
});
