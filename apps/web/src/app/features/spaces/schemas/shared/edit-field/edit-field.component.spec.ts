import { Component, signal, viewChild, ChangeDetectionStrategy } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormBuilder, FormGroup } from '@angular/forms';
import { Schema, SchemaFieldKind, SchemaType } from '@localess/shared';
import { Choice } from '@shared/components/deprecated';
import { describe, expect, it } from 'vitest';
import { linkSettingsToKind } from '../field-settings';
import { linkDeprecation } from '../link-deprecation';
import { EditFieldComponent } from './edit-field.component';

const SCHEMAS: Schema[] = [
  { id: 'node-b', name: 'node-b', type: SchemaType.NODE, displayName: 'Bravo' } as Schema,
  { id: 'node-a', name: 'node-a', type: SchemaType.NODE, displayName: 'Alpha' } as Schema,
  { id: 'node-c', name: 'node-c', type: SchemaType.NODE } as Schema,
  { id: 'enum-a', name: 'enum-a', type: SchemaType.ENUM, displayName: 'Colors' } as Schema,
];

/** As the editor builds a field's form. */
function baseForm(fb: FormBuilder): FormGroup {
  const form = fb.group({
    name: [''],
    kind: [''],
    displayName: [''],
    required: [false],
    description: [''],
    deprecated: [false],
    deprecatedDescription: [''],
  });
  linkDeprecation(form);
  linkSettingsToKind(fb, form);
  return form;
}

const chooseKind = (form: FormGroup, kind: SchemaFieldKind) => form.controls['kind'].setValue(kind);

@Component({
  template: `<ll-schema-field-edit [form]="form()" [schemas]="schemas()" />`,
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [EditFieldComponent],
})
class EditFieldHostComponent {
  private readonly fb = new FormBuilder();
  readonly form = signal<FormGroup>(baseForm(this.fb));
  readonly schemas = signal<Schema[]>(SCHEMAS);
  readonly editField = viewChild.required(EditFieldComponent);
}

describe('EditFieldComponent', () => {
  function setup() {
    const fixture = TestBed.createComponent(EditFieldHostComponent);
    fixture.detectChanges();
    return { fixture, host: fixture.componentInstance, editField: fixture.componentInstance.editField() };
  }

  it('counts empty optional texts as 0 characters, never NaN (a new field has none of them)', () => {
    const { host, fixture } = setup();
    host.form.set(
      new FormBuilder().group({
        name: ['title'],
        kind: [''],
        displayName: [null],
        required: [false],
        description: [null],
        deprecated: [null],
        deprecatedDescription: [null],
      }),
    );
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).not.toContain('NaN');
    expect(text).toContain('250 characters left');
  });

  it('asks for the deprecation message only while the field is deprecated, and keeps both when the kind changes', () => {
    const { host, editField, fixture } = setup();
    const host$ = fixture.nativeElement as HTMLElement;
    expect(host$.querySelector('#deprecatedDescription')).toBeNull();

    chooseKind(editField.form(), SchemaFieldKind.TEXT);
    host.form().patchValue({ kind: SchemaFieldKind.TEXT, deprecatedDescription: 'Use title' });
    host$.querySelector<HTMLElement>('hlm-switch:has(#deprecated) button, button#deprecated')!.click();
    fixture.detectChanges();
    expect(host$.querySelector<HTMLTextAreaElement>('#deprecatedDescription')?.value).toBe('Use title');
    expect(host$.textContent).toContain('241 characters left');
    // Its box comes last, after the settings of the kind.
    const controls = [...host$.querySelectorAll('input[id], textarea[id]')].map(it => it.id);
    expect(controls.at(-1)).toBe('deprecatedDescription');
    expect(controls).toContain('maxLength');

    chooseKind(editField.form(), SchemaFieldKind.NUMBER);
    expect(host.form().value).toMatchObject({ deprecated: true, deprecatedDescription: 'Use title' });
  });

  describe('form input propagation (reference identity)', () => {
    it('mutations made by the child are visible on the parent-owned FormGroup instance', () => {
      const { host, editField } = setup();
      chooseKind(editField.form(), SchemaFieldKind.TEXT);
      expect(editField.form()).toBe(host.form());
      expect(host.form().contains('translatable')).toBe(true);
      expect(host.form().contains('minLength')).toBe(true);
      expect(host.form().contains('maxLength')).toBe(true);
    });

    it('picks up a new FormGroup instance when the parent swaps the input value', async () => {
      const { host, editField, fixture } = setup();
      const replacement = baseForm(new FormBuilder());
      host.form.set(replacement);
      await fixture.whenStable();
      expect(editField.form()).toBe(replacement);
    });
  });

  describe('the settings of a kind', () => {
    const ALL_CONTROLS = [
      'translatable',
      'minLength',
      'maxLength',
      'minValue',
      'maxValue',
      'source',
      'options',
      'minValues',
      'maxValues',
      'schemas',
      'fileType',
      'path',
    ];

    function controlsAfter(kind: SchemaFieldKind): { present: string[]; absent: string[] } {
      const { editField } = setup();
      chooseKind(editField.form(), kind);
      const present = ALL_CONTROLS.filter(name => editField.form().contains(name));
      const absent = ALL_CONTROLS.filter(name => !editField.form().contains(name));
      return { present, absent };
    }

    it('TEXT adds translatable/minLength/maxLength and removes everything else', () => {
      const { present, absent } = controlsAfter(SchemaFieldKind.TEXT);
      expect(present.sort()).toEqual(['maxLength', 'minLength', 'translatable']);
      expect(absent).toEqual(expect.arrayContaining(['minValue', 'maxValue', 'source', 'options', 'schemas', 'fileType', 'path']));
    });

    it('NUMBER adds translatable/minValue/maxValue', () => {
      const { present } = controlsAfter(SchemaFieldKind.NUMBER);
      expect(present.sort()).toEqual(['maxValue', 'minValue', 'translatable']);
    });

    it('OPTIONS adds translatable/source/minValues/maxValues', () => {
      const { present } = controlsAfter(SchemaFieldKind.OPTIONS);
      expect(present.sort()).toEqual(['maxValues', 'minValues', 'source', 'translatable']);
    });

    it('ASSET adds translatable/fileType', () => {
      const { present } = controlsAfter(SchemaFieldKind.ASSET);
      expect(present.sort()).toEqual(['fileType', 'translatable']);
    });

    it('REFERENCE adds path and removes translatable (unlike every other kind)', () => {
      const { present, absent } = controlsAfter(SchemaFieldKind.REFERENCE);
      expect(present).toEqual(['path']);
      expect(absent).toContain('translatable');
    });

    it('SCHEMA adds schemas and removes translatable (unlike every other kind)', () => {
      const { present, absent } = controlsAfter(SchemaFieldKind.SCHEMA);
      expect(present).toEqual(['schemas']);
      expect(absent).toContain('translatable');
    });

    it.each([SchemaFieldKind.SCHEMA, SchemaFieldKind.SCHEMAS])('%s requires at least one allowed schema', kind => {
      const { editField } = setup();
      chooseKind(editField.form(), kind);
      const schemas = editField.form().controls['schemas'];

      expect(schemas.hasError('required')).toBe(true);
      schemas.setValue([]);
      expect(schemas.hasError('required')).toBe(true);
      schemas.setValue(['node-a']);
      expect(schemas.valid).toBe(true);
    });
  });

  it.each([SchemaFieldKind.SCHEMA, SchemaFieldKind.SCHEMAS])(
    '%s starts its allowed schemas as an empty list, so the multi-select can add to it',
    kind => {
      const { editField } = setup();
      chooseKind(editField.form(), kind);

      expect(editField.form().controls['schemas'].value).toEqual([]);
    },
  );

  describe('nodeSchemas / enumSchemas', () => {
    it('filters to NODE type schemas, sorted', () => {
      const { editField } = setup();
      expect(editField.nodeSchemas().map(s => s.id)).toEqual(['node-a', 'node-b', 'node-c']);
    });

    it('filters to ENUM type schemas', () => {
      const { editField } = setup();
      expect(editField.enumSchemas().map(s => s.id)).toEqual(['enum-a']);
    });
  });

  describe('what Required says of itself', () => {
    const note = (fixture: { nativeElement: unknown }) =>
      (fixture.nativeElement as HTMLElement).querySelector('#required-note')?.textContent?.trim();
    const requiredSwitch = (fixture: { nativeElement: unknown }) =>
      (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('hlm-switch:has(#required) button, button#required')!;

    const formOf = (kind: SchemaFieldKind, value: object) => {
      const form = baseForm(new FormBuilder());
      chooseKind(form, kind);
      form.patchValue(value);
      return form;
    };

    it('is off, disabled and says why while the field is deprecated', () => {
      const { host, fixture } = setup();
      const clickDeprecated = () => {
        (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('hlm-switch:has(#deprecated) button, button#deprecated')!.click();
        fixture.detectChanges();
      };
      host.form.set(formOf(SchemaFieldKind.TEXT, { required: true }));
      fixture.detectChanges();
      expect(note(fixture)).toBeUndefined();
      expect(requiredSwitch(fixture).disabled).toBe(false);

      clickDeprecated();
      expect(note(fixture)).toBe("A deprecated field can't be required.");
      expect(requiredSwitch(fixture).disabled).toBe(true);
      expect(requiredSwitch(fixture).getAttribute('aria-checked')).toBe('false');
      expect(requiredSwitch(fixture).getAttribute('aria-describedby')).toContain('required-note');

      clickDeprecated();
      expect(note(fixture)).toBeUndefined();
      expect(requiredSwitch(fixture).disabled).toBe(false);
      expect(requiredSwitch(fixture).getAttribute('aria-checked')).toBe('true');
    });

    it('stays on, and says it does not apply, while all the field can hold is deprecated', () => {
      const { host, fixture } = setup();
      host.schemas.set([...SCHEMAS, { name: 'old', type: SchemaType.NODE, deprecated: true } as Schema]);
      host.form.set(formOf(SchemaFieldKind.SCHEMAS, { required: true, schemas: ['old'] }));
      fixture.detectChanges();
      expect(note(fixture)).toBe('Not applied: everything this field can hold is deprecated.');
      expect(requiredSwitch(fixture).disabled).toBe(false);
      expect(requiredSwitch(fixture).getAttribute('aria-checked')).toBe('true');

      for (const value of [
        { required: true, schemas: ['old', 'node-a'] },
        { required: false, schemas: ['old'] },
      ]) {
        host.form.set(formOf(SchemaFieldKind.SCHEMAS, value));
        fixture.detectChanges();
        expect(note(fixture)).toBeUndefined();
      }
    });
  });

  describe('deprecated enums and nodes', () => {
    const deprecated = (name: string) => ({ ...SCHEMAS.find(it => it.name === name), deprecated: true }) as Schema;
    // The names listed; one in brackets can not be chosen.
    const offered = (all: Choice<Schema>[]) => all.map(it => (it.disabled ? `(${it.item.name})` : it.item.name));

    it('are listed last, to be chosen only for a field that names them already, also while it is edited', () => {
      const { host, editField, fixture } = setup();
      host.schemas.set([...SCHEMAS.filter(it => !['node-a', 'enum-a'].includes(it.name)), deprecated('node-a'), deprecated('enum-a')]);
      fixture.detectChanges();
      expect(offered(editField['nodeChoices']())).toEqual(['node-b', 'node-c', '(node-a)']);
      expect(offered(editField['enumChoices']())).toEqual(['(enum-a)']);

      const fb = new FormBuilder();
      const using = baseForm(fb);
      using.addControl('source', fb.control('enum-a'));
      using.addControl('schemas', fb.control(['node-a']));
      host.form.set(using);
      fixture.detectChanges();
      using.patchValue({ source: '', schemas: [] });
      expect(offered(editField['nodeChoices']())).toEqual(['node-b', 'node-c', 'node-a']);
      expect(offered(editField['enumChoices']())).toEqual(['enum-a']);
    });

    it('are named under the field that uses them, with their message', () => {
      const { host, editField, fixture } = setup();
      host.schemas.set([{ ...deprecated('enum-a'), deprecatedDescription: 'Use brand' } as Schema, deprecated('node-a')]);
      chooseKind(editField.form(), SchemaFieldKind.OPTION);
      host.form().patchValue({ kind: SchemaFieldKind.OPTION, source: 'enum-a' });
      fixture.detectChanges();

      expect(editField['deprecatedChoices']()).toEqual(['Colors is deprecated: Use brand']);
      const messages = [...(fixture.nativeElement as HTMLElement).querySelectorAll('ll-deprecation-message')];
      expect(messages.map(it => it.textContent?.trim())).toEqual(['Colors is deprecated: Use brand']);
    });
  });

  describe('schemaIdToString / enumSchemaIdToString', () => {
    it('returns displayName when present, falling back to id', () => {
      const { editField } = setup();
      expect(editField.schemaIdToString('node-a')).toBe('Alpha');
      expect(editField.schemaIdToString('node-c')).toBe('node-c');
      expect(editField.schemaIdToString('missing')).toBe('missing');
    });

    it('formats enum labels as "id (displayName)" when displayName is present', () => {
      const { editField } = setup();
      expect(editField.enumSchemaIdToString('enum-a')).toBe('enum-a (Colors)');
      expect(editField.enumSchemaIdToString('missing')).toBe('missing');
    });
  });
});
