import { DIALOG_DATA } from '@angular/cdk/dialog';
import { TestBed } from '@angular/core/testing';
import { Schema, SchemaField, SchemaFieldKind } from '@localess/shared';
import { BrnDialogRef } from '@spartan-ng/brain/dialog';
import { vi } from 'vitest';

import { LossDialogComponent } from './loss-dialog.component';
import { describeLoss, LossDialogContext } from './loss-dialog.model';

describe('LossDialogComponent', () => {
  function setup(context: LossDialogContext) {
    const close = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        { provide: DIALOG_DATA, useValue: context },
        { provide: BrnDialogRef, useValue: { close, registerDescription: vi.fn(), unregisterDescription: vi.fn() } },
      ],
    });
    const fixture = TestBed.createComponent(LossDialogComponent);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    return { element, text: element.textContent?.replace(/\s+/g, ' ') ?? '', close };
  }

  const first = ['a', 'b', 'c', 'd', 'e'].map(it => ({ name: it.toUpperCase(), fullSlug: it }));

  it('lists each loss with its documents, and how many more', () => {
    const { text } = setup({
      items: [
        { label: 'Banner, in the field Body', documents: { count: 7, first } },
        { label: 'Deleted or renamed field Teaser', documents: { count: 1, first: [{ name: 'Home', fullSlug: 'home' }] } },
      ],
    });

    expect(text).toContain('Content will disappear from your website');
    expect(text).toMatch(/Banner, in the field Body ?7 documents A \(a\) .* E \(e\) ?and 2 more/);
    expect(text).toMatch(/Deleted or renamed field Teaser ?1 document ?Home \(home\)/);
    expect(text.match(/more/g)).toHaveLength(1);
  });

  it('says so when the documents could not be counted', () => {
    const { text } = setup({ items: [{ label: 'Deleted or renamed field Teaser' }] });

    expect(text).toContain('Content may disappear from your website');
    expect(text).toContain('could not be counted');
    expect(text).toContain('Deleted or renamed field Teaser');
  });

  it('points at deprecating when asked to', () => {
    const items = [{ label: 'x' }];
    expect(setup({ items }).text).not.toContain('deprecated');
    TestBed.resetTestingModule();
    expect(setup({ items, offerDeprecation: true }).text).toContain('mark the field as deprecated instead of deleting it');
  });

  it('answers true only on Save Anyway', () => {
    const { element, close } = setup({ items: [{ label: 'x' }] });
    const buttons = [...element.querySelectorAll('button')];

    expect(buttons.map(it => it.textContent?.trim())).toEqual(['Cancel', 'Save Anyway']);
    buttons[1].click();

    expect(close).toHaveBeenCalledExactlyOnceWith(true);
  });
});

describe('describeLoss', () => {
  const body = { name: 'body', kind: SchemaFieldKind.SCHEMAS, displayName: 'Body', schemas: ['banner'] } as SchemaField;
  const schemas = [{ name: 'banner', displayName: 'Banner' }, { name: 'card' }] as Schema[];

  it('names fields and schemas as the editor shows them, by their name without a display name', () => {
    expect(describeLoss({ reason: 'schema-unlisted', field: 'body', schema: 'banner' }, [body], [body], schemas)).toBe(
      'Banner, in the field Body',
    );
    expect(describeLoss({ reason: 'schema-unlisted', field: 'teaser', schema: 'card' }, [body], [], schemas)).toBe(
      'card, in the field teaser',
    );
    expect(describeLoss({ reason: 'field-removed', field: 'body' }, [body], [], schemas)).toBe('Deleted or renamed field Body');
  });

  it('names the new kind of a field that changed it', () => {
    const text = { name: 'body', kind: SchemaFieldKind.TEXTAREA } as SchemaField;
    expect(describeLoss({ reason: 'kind-changed', field: 'body' }, [body], [text], schemas)).toBe('Field Body, changed to Text Area');
  });
});
