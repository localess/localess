import { DIALOG_DATA } from '@angular/cdk/dialog';
import { TestBed } from '@angular/core/testing';
import { Schema, SchemaType, SchemaUsage } from '@localess/shared';
import { BrnDialogRef } from '@spartan-ng/brain/dialog';
import { vi } from 'vitest';

import { InUseDialogComponent } from './in-use-dialog.component';

describe('InUseDialogComponent', () => {
  const none = { count: 0, first: [] };

  function setup(schema: Partial<Schema>, usage: Partial<SchemaUsage>) {
    const close = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        { provide: DIALOG_DATA, useValue: { schema, usage: { fields: [], contents: none, blocks: none, ...usage } } },
        { provide: BrnDialogRef, useValue: { close, registerDescription: vi.fn(), unregisterDescription: vi.fn() } },
      ],
    });
    const fixture = TestBed.createComponent(InUseDialogComponent);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const boxes = [...element.querySelectorAll('ll-schema-usage > ul > li')].map(it => it.textContent?.replace(/\s+/g, ' ').trim());
    return { text: element.textContent?.replace(/\s+/g, ' ') ?? '', boxes, buttons: [...element.querySelectorAll('button')], close };
  }

  it('says why, lists the documents and how many more, and marks it as deprecated on request', () => {
    const first = ['a', 'b', 'c', 'd', 'e'].map(it => ({ name: it.toUpperCase(), fullSlug: `docs/${it}` }));
    const page = { name: 'LandingPage', displayName: 'Landing Page', type: SchemaType.ROOT };
    const { text, boxes, buttons, close } = setup(page, { contents: { count: 23, first } });

    expect(text).toContain("Landing Page can't be deleted");
    expect(text).toContain('its documents could no longer be edited without it');
    expect(boxes).toHaveLength(1);
    expect(boxes[0]).toMatch(/^Documents 23 ?A \(docs\/a\).*E \(docs\/e\) ?and 18 more$/);
    expect(text).toContain('Mark it as deprecated: nobody can add new documents, and these can still be edited.');
    expect(buttons.map(it => it.textContent?.trim())).toEqual(['Cancel', 'Mark as Deprecated']);
    buttons[1].click();
    expect(close).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('lists the documents with its blocks, and the fields that name it', () => {
    const blocks = { count: 1, first: [{ name: 'Home', fullSlug: 'home' }] };
    const { text, boxes } = setup({ name: 'banner', type: SchemaType.NODE }, { blocks, fields: [{ schema: 'page', field: 'body' }] });

    expect(text).toContain("banner can't be deleted");
    expect(text).toContain('its blocks could no longer be edited');
    expect(boxes).toEqual([
      expect.stringMatching(/^Documents with its blocks 1 ?Home \(home\)$/),
      expect.stringMatching(/^Fields 1 ?page › body$/),
    ]);
  });

  it('only closes for one that is deprecated already', () => {
    const { text, buttons } = setup(
      { name: 'colors', type: SchemaType.ENUM, deprecated: true },
      { fields: [{ schema: 'page', field: 'color' }] },
    );

    expect(text).toContain('its fields would have no options without it');
    expect(text).toContain('It is deprecated already.');
    expect(buttons.map(it => it.textContent?.trim())).toEqual(['Close']);
  });
});
