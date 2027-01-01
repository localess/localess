import { TestBed } from '@angular/core/testing';
import { FormControl, Validators } from '@angular/forms';
import { CONTENT_SLUG_PATTERN, SCHEMA_NAME_PATTERN, TRANSLATION_KEY_PATTERN } from '@localess/shared';
import { CommonPattern } from '@shared/validators/common.validator';

import { FormErrorHandlerService } from './form-error-handler.service';

describe('FormErrorHandlerService', () => {
  function setup() {
    return TestBed.inject(FormErrorHandlerService);
  }

  it('returns null when there are no errors', () => {
    const service = setup();
    expect(service.errors(null)).toBeNull();
    expect(service.errors(undefined)).toBeNull();
    expect(service.errors({})).toBeNull();
  });

  it('required', () => {
    const service = setup();
    expect(service.errors({ required: true })).toBe('Field is required.');
  });

  it('minlength includes the required length', () => {
    const service = setup();
    expect(service.errors({ minlength: { requiredLength: 5 } })).toBe('Minimum length is 5.');
  });

  it('maxlength includes the required length', () => {
    const service = setup();
    expect(service.errors({ maxlength: { requiredLength: 10 } })).toBe('Maximum length is 10.');
  });

  it('the limits of lists and dates', () => {
    const service = setup();
    expect(service.errors({ minEntries: { min: 2, actual: 1 } })).toBe('Should have at least 2 entries.');
    expect(service.errors({ maxEntries: { max: 1, actual: 2 } })).toBe('Should have at most 1 entry.');
    expect(service.errors({ minDate: { min: '2026-01-01' } })).toBe('Should not be before 2026-01-01.');
    expect(service.errors({ maxDate: { max: '2026-05-05T18:00' } })).toBe('Should not be after 2026-05-05 18:00.');
  });

  it('min includes the minimum value', () => {
    const service = setup();
    expect(service.errors({ min: { min: 1 } })).toBe('Minimum value is 1.');
  });

  it('max includes the maximum value', () => {
    const service = setup();
    expect(service.errors({ max: { max: 100 } })).toBe('Maximum value is 100.');
  });

  it('email', () => {
    const service = setup();
    expect(service.errors({ email: true })).toBe('Field should be email.');
  });

  it('noSpace / noSpaceAtStart / noSpaceAtEnd / noSpaceAround', () => {
    const service = setup();
    expect(service.errors({ noSpace: true })).toBe('No spaces allowed.');
    expect(service.errors({ noSpaceAtStart: true })).toBe('No spaces at start.');
    expect(service.errors({ noSpaceAtEnd: true })).toBe('No spaces at end.');
    expect(service.errors({ noSpaceAround: true })).toBe('No spaces at start and end.');
  });

  it('requireObject', () => {
    const service = setup();
    expect(service.errors({ requireObject: true })).toBe('Choose value from the drop-down.');
  });

  it('typeNameTaken says which schema, and when only the case differs', () => {
    const errors = (typeName: string, other: string, otherTypeName: string) =>
      setup().errors({ typeNameTaken: { typeName, other, otherTypeName } });
    expect(errors('HeroCard', 'hero-card', 'HeroCard')).toBe(
      "Takes the name HeroCard in types and components, as the schema 'hero-card' does.",
    );
    expect(errors('Herocard', 'hero-card', 'HeroCard')).toBe(
      "Takes the name Herocard in types and components, which differs only in case from HeroCard of the schema 'hero-card'.",
    );
  });

  it('reservedPrefix', () => {
    expect(setup().errors({ reservedPrefix: { prefix: 'Localess' } })).toBe('Names starting with Localess are reserved.');
  });

  it('reservedName', () => {
    const service = setup();
    expect(service.errors({ reservedName: true })).toBe('The value is already reserved.');
  });

  it('pattern explains the translation key rule in words, not as a regex', () => {
    const service = setup();
    // Validators.pattern(regex) reports the regex as its string form.
    const message = service.errors({ pattern: { requiredPattern: String(TRANSLATION_KEY_PATTERN) } });
    expect(message).toBe(
      'Should contain only a-z, A-Z, 0-9, dot (.), hyphen (-) and underscore (_). Should start with a letter and end with a letter or a digit.',
    );
  });

  it("previewUrl names both rules: absolute http(s), and not the app's own origin", () => {
    expect(setup().errors({ previewUrl: true })).toBe(
      'Should be an absolute http:// or https:// URL of your site, on another origin than Localess.',
    );
  });

  it('webhookUrl says local http depends on the server', () => {
    expect(setup().errors({ webhookUrl: true })).toBe(
      'Should be an https:// URL (http:// only to localhost, where the server allows internal targets).',
    );
  });

  it('pattern falls back to a generic message for an unrecognized pattern', () => {
    const service = setup();
    expect(service.errors({ pattern: { requiredPattern: '^unknown$' } })).toBe("Doesn't match the pattern ^unknown$");
  });

  it('pattern recognizes JSON_NAME', () => {
    const service = setup();
    const message = service.errors({ pattern: { requiredPattern: `^${CommonPattern.JSON_NAME}$` } });
    expect(message).toMatch(/^Should contain with a-z, A-Z, 0-9, and underscore/);
  });

  it('pattern recognizes a content slug, as the slug field reports it', () => {
    const service = setup();
    const message = service.errors(new FormControl('-post', Validators.pattern(CONTENT_SLUG_PATTERN)).errors);
    expect(message).toMatch(/Should start and end with a letter or a digit\.$/);
  });

  it('pattern recognizes ID', () => {
    const service = setup();
    const message = service.errors({ pattern: { requiredPattern: `^${CommonPattern.ID}$` } });
    expect(message).toMatch(/^Should contain only a-z, A-Z, 0-9, hyphen \(-\), dot \(\.\) and underscore/);
  });

  it('pattern recognizes the schema name pattern', () => {
    const service = setup();
    const message = service.errors({ pattern: { requiredPattern: String(SCHEMA_NAME_PATTERN) } });
    expect(String(SCHEMA_NAME_PATTERN)).toBe(String(TRANSLATION_KEY_PATTERN));
    expect(message).toBe(
      'Should contain only a-z, A-Z, 0-9, dot (.), hyphen (-) and underscore (_). Should start with a letter and end with a letter or a digit.',
    );
  });

  it('pattern recognizes ENUM_VALUE', () => {
    const service = setup();
    const message = service.errors({ pattern: { requiredPattern: `^${CommonPattern.ENUM_VALUE}$` } });
    expect(message).toBe(
      'Should contain only a-z, A-Z, 0-9, hyphen (-) and underscore (_). Should start with a letter and end with a letter or a digit.',
    );
  });

  it('says which enum value is used twice', () => {
    const service = setup();
    expect(service.errors({ duplicateEnumValue: { value: 'large' } })).toBe("The value 'large' is used twice.");
  });

  it('pattern recognizes SCHEMA_FIELD_NAME_TRANSLATION', () => {
    const service = setup();
    const message = service.errors({ pattern: { requiredPattern: CommonPattern.SCHEMA_FIELD_NAME_TRANSLATION } });
    expect(message).toBe('_i18n_ is reserved for translations. Please avoid using it in the field name.');
  });

  it('returns null for an unrecognized error key', () => {
    const service = setup();
    expect(service.errors({ somethingElse: true })).toBeNull();
  });
});
