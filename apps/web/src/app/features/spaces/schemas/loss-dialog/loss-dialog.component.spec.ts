import { DIALOG_DATA } from '@angular/cdk/dialog';
import { TestBed } from '@angular/core/testing';
import { Schema, SchemaField, SchemaFieldKind, SchemaType } from '@localess/shared';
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
        { label: 'Banner, in the field Body', documents: { count: 7, first }, effect: 'goes' },
        { label: 'Deleted or renamed field Teaser', documents: { count: 1, first: [{ name: 'Home', fullSlug: 'home' }] }, effect: 'goes' },
      ],
    });

    expect(text).toContain('Content will disappear from your website');
    expect(text).toMatch(/Banner, in the field Body ?7 documents A \(a\) .* E \(e\) ?and 2 more/);
    expect(text).toMatch(/Deleted or renamed field Teaser ?1 document ?Home \(home\)/);
    expect(text.match(/more/g)).toHaveLength(1);
  });

  it('says so when the documents could not be counted', () => {
    const { text } = setup({ items: [{ label: 'Deleted or renamed field Teaser', effect: 'goes' }] });

    expect(text).toContain('Content may disappear from your website');
    expect(text).toContain('could not be counted');
    expect(text).toContain('Deleted or renamed field Teaser');
  });

  it('keeps values that stay apart from the content that goes', () => {
    const stays = {
      label: 'Field Size, changed to Number',
      documents: { count: 1, first: [{ name: 'Home', fullSlug: 'home' }] },
      effect: 'stays' as const,
    };
    const both = setup({ items: [stays, { label: 'Deleted or renamed field Teaser', documents: { count: 7, first }, effect: 'goes' }] });

    expect(both.text).toContain('Content will disappear from your website');
    expect(both.text).toMatch(
      /Teaser ?7 documents .*These values stay on your website as they are.*Field Size, changed to Number ?1 document/,
    );
    expect(both.text).toContain('Undo the change in the schema and it is back');

    TestBed.resetTestingModule();
    const { text } = setup({ items: [stays] });
    expect(text).toContain('Content will not fit its field');
    expect(text).toContain('Field Size, changed to Number');
    expect(text).not.toContain('disappear');
    expect(text).not.toContain('it is back');
  });

  it('says that translations of a field that has none any more go with the next save', () => {
    const translations = { label: 'Translations of the field Title', effect: 'goes' as const, untilSaved: true };
    const { text } = setup({ items: [translations] });
    expect(text).toContain('Content may disappear from your website');
    expect(text).toContain('only until the document is saved again: then they are deleted');
    expect(text).not.toContain('it is back');

    TestBed.resetTestingModule();
    const both = setup({ items: [translations, { label: 'Deleted or renamed field Teaser', effect: 'goes' }] });
    expect(both.text).toContain('then they are deleted');
    expect(both.text).toContain('it is back');
  });

  it('says that old translations come back, and how to keep what is shown', () => {
    const documents = { count: 1, first: [{ name: 'Home', fullSlug: 'home' }] };
    const old = { label: 'Old translations of the field Title', documents, effect: 'returns' as const };
    const { text } = setup({ items: [old] });
    expect(text).toContain('Old translations will come back on your website');
    expect(text).toContain('instead of what it shows now');
    expect(text).toMatch(/Old translations of the field Title ?1 document ?Home \(home\)/);
    expect(text).toContain('save each of these documents once');
    expect(text).not.toContain('disappear');

    TestBed.resetTestingModule();
    const both = setup({ items: [old, { label: 'Deleted or renamed field Teaser', documents, effect: 'goes' }] });
    expect(both.text).toContain('Content will disappear from your website');
    expect(both.text).toMatch(
      /Teaser.*Old translations come back, instead of what your website shows now:.*Old translations of the field Title/,
    );
  });

  it('offers to keep what goes, deprecated, when asked to', () => {
    const items = [{ label: 'x', effect: 'goes' as const }];
    const { text, element, close } = setup({ items, offerDeprecation: 'field' });
    const buttons = [...element.querySelectorAll('button')];

    expect(text).toContain('keep the field and mark it as deprecated');
    expect(buttons.map(it => it.textContent?.trim())).toEqual(['Save Anyway', 'Cancel', 'Mark as Deprecated']);
    expect(buttons.map(it => it.hasAttribute('cdkFocusInitial'))).toEqual([false, false, true]);
    buttons[2].click();
    expect(close).toHaveBeenCalledExactlyOnceWith('deprecate');
    TestBed.resetTestingModule();
    expect(setup({ items, offerDeprecation: 'value' }).text).toContain('keep the value and mark it as deprecated');
  });

  it('says what to do instead of changing the kind of a field', () => {
    const items = [{ label: 'Field Size, changed to Number', effect: 'stays' as const }];
    const { text } = setup({ items, kindChanges: [{ field: 'Size', kind: 'Number' }] });

    expect(text).toContain('keep Size as it is, mark it as deprecated, and add a new Number field.');
  });

  it('saves only on Save Anyway; Cancel has the focus', () => {
    const { element, text, close } = setup({ items: [{ label: 'x', effect: 'goes' }] });
    const buttons = [...element.querySelectorAll('button')];

    expect(text).not.toContain('Better:');
    expect(buttons.map(it => it.textContent?.trim())).toEqual(['Save Anyway', 'Cancel']);
    expect(buttons.map(it => it.hasAttribute('cdkFocusInitial'))).toEqual([false, true]);
    buttons[0].click();

    expect(close).toHaveBeenCalledExactlyOnceWith('save');
  });
});

describe('describeLoss', () => {
  const page = (...fields: Partial<SchemaField>[]) => ({ name: 'page', type: SchemaType.ROOT, fields }) as Schema;
  const body = { name: 'body', kind: SchemaFieldKind.SCHEMAS, displayName: 'Body', schemas: ['banner'] };
  const schemas = [{ name: 'banner', displayName: 'Banner' }, { name: 'card' }, { name: 'palette', displayName: 'Palette' }] as Schema[];

  it('names fields and schemas as the editor shows them, by their name without a display name', () => {
    expect(describeLoss({ reason: 'schema-unlisted', field: 'body', schema: 'banner' }, page(body), page(body), schemas)).toBe(
      'Banner, in the field Body',
    );
    expect(describeLoss({ reason: 'schema-unlisted', field: 'teaser', schema: 'card' }, page(body), page(), schemas)).toBe(
      'card, in the field teaser',
    );
    expect(describeLoss({ reason: 'field-removed', field: 'body' }, page(body), page(), schemas)).toBe('Deleted or renamed field Body');
    expect(describeLoss({ reason: 'untranslated', field: 'body' }, page(body), page(), schemas)).toBe('Translations of the field Body');
    expect(describeLoss({ reason: 'translations-restored', field: 'body' }, page(body), page(body), schemas)).toBe(
      'Old translations of the field Body',
    );
  });

  it('names the new kind, or the new enum, of a field that changed it', () => {
    const text = page({ name: 'body', kind: SchemaFieldKind.TEXTAREA });
    expect(describeLoss({ reason: 'kind-changed', field: 'body' }, page(body), text, schemas)).toBe('Field Body, changed to Text Area');
    expect(describeLoss({ reason: 'kind-mismatch', field: 'body' }, page(body), text, schemas)).toBe('Field Body, changed to Text Area');
    const option = page({ name: 'color', kind: SchemaFieldKind.OPTION, source: 'palette' });
    expect(describeLoss({ reason: 'source-changed', field: 'color' }, page(), option, schemas)).toBe(
      'Field color, options that Palette does not have',
    );
  });

  it("names an enum's value as editors see it, with the stored one when it differs", () => {
    const values = [
      { name: 'Dark red', value: 'red' },
      { name: 'green', value: 'green' },
    ];
    const before = { name: 'colors', type: SchemaType.ENUM, values } as Schema;
    const describe = (value: string) =>
      describeLoss({ reason: 'value-removed', value }, before, { ...before, values: [] } as Schema, schemas);

    expect(describe('red')).toBe('Deleted or changed option Dark red (red)');
    expect(describe('green')).toBe('Deleted or changed option green');
    expect(describe('blue')).toBe('Deleted or changed option blue');
  });
});
