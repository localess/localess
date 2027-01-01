import { FormControl } from '@angular/forms';

import { SchemaValidator } from './schema.validator';

describe('SchemaValidator', () => {
  describe('ID', () => {
    it('is invalid when empty (required)', () => {
      expect(new FormControl('', SchemaValidator.ID).hasError('required')).toBe(true);
    });

    it('is invalid when it contains a space', () => {
      expect(new FormControl('My Schema', SchemaValidator.ID).hasError('noSpace')).toBe(true);
    });

    it('is invalid when shorter than 2 characters', () => {
      expect(new FormControl('A', SchemaValidator.ID).hasError('minlength')).toBe(true);
    });

    it('is valid for a well-formed id', () => {
      expect(new FormControl('MySchema', SchemaValidator.ID).valid).toBe(true);
    });

    it('takes the names the server takes: -, _ and . inside, a letter first, a letter or digit last', () => {
      for (const name of ['hero-banner', 'hero_banner', 'blog.post', 'h1']) {
        expect(new FormControl(name, SchemaValidator.ID).valid, name).toBe(true);
      }
      for (const name of ['1card', 'card-', '-card', 'card!']) {
        expect(new FormControl(name, SchemaValidator.ID).hasError('pattern'), name).toBe(true);
      }
      expect(new FormControl('x'.repeat(51), SchemaValidator.ID).hasError('maxlength')).toBe(true);
    });
  });

  describe('typeNameFree', () => {
    it('refuses a name that takes the type name of another schema', () => {
      const control = new FormControl('hero-banner', SchemaValidator.typeNameFree(['HeroBanner', 'Page']));
      expect(control.getError('typeNameTaken')).toEqual({ typeName: 'HeroBanner', other: 'HeroBanner', otherTypeName: 'HeroBanner' });
      const otherCase = new FormControl('herobanner', SchemaValidator.typeNameFree(['hero-banner']));
      expect(otherCase.getError('typeNameTaken')).toEqual({ typeName: 'Herobanner', other: 'hero-banner', otherTypeName: 'HeroBanner' });
    });

    it('takes a type name no other schema takes, and the renamed schema its own', () => {
      expect(new FormControl('hero-banner', SchemaValidator.typeNameFree(['Page'])).valid).toBe(true);
      expect(new FormControl('HeroBanner', SchemaValidator.typeNameFree(['heroBanner', 'Page'], 'heroBanner')).valid).toBe(true);
    });
  });

  describe('fieldRange', () => {
    it('refuses a minimum above its maximum, leaving signs to each input', () => {
      const range = (value: object) => SchemaValidator.fieldRange(new FormControl(value));
      expect(range({ minLength: 5, maxLength: 3 })).toEqual({
        fieldRange: { message: 'Field minLength (5) is greater than maxLength (3): no value can satisfy both' },
      });
      expect(range({ minValues: 1, maxValues: 3 })).toBeNull();
      expect(range({ kind: 'date', minDate: '2026-02-01', maxDate: '2026-01-01' })).toEqual({
        fieldRange: { message: 'Earliest is after Latest: no value can satisfy both' },
      });
      expect(range({ kind: 'date', minDate: '12026-02-01' })?.['fieldRange'].message).toContain('is not a date');
      expect(range({ kind: 'date', minDate: '2026-02-01', maxDate: '' })).toBeNull();
      expect(range({ minLength: -1 })).toBeNull();
    });

    it('takes only whole numbers as lengths and counts', () => {
      for (const validators of [
        SchemaValidator.FIELD_MIN_LENGTH,
        SchemaValidator.FIELD_MAX_LENGTH,
        SchemaValidator.FIELD_MIN_VALUES,
        SchemaValidator.FIELD_MAX_VALUES,
      ]) {
        expect(new FormControl(1.5, validators).hasError('wholeNumber')).toBe(true);
        expect(new FormControl(2, validators).valid).toBe(true);
        expect(new FormControl(null, validators).valid).toBe(true);
      }
    });

    it('takes a negative maximum on neither length nor count input', () => {
      expect(new FormControl(-1, SchemaValidator.FIELD_MAX_LENGTH).hasError('min')).toBe(true);
      expect(new FormControl(-1, SchemaValidator.FIELD_MAX_VALUES).hasError('min')).toBe(true);
    });
  });

  describe('ID (reserved type names)', () => {
    it('refuses a name whose type name is reserved', () => {
      for (const name of ['localess', 'localess-hero', 'LocalessContent'])
        expect(new FormControl(name, SchemaValidator.ID).errors, name).toEqual({ reservedPrefix: { prefix: 'Localess' } });
      for (const name of ['content-data', 'translations', 'locales-switcher'])
        expect(new FormControl(name, SchemaValidator.ID).errors, name).toBeNull();
    });
  });

  describe('TYPE', () => {
    it('is invalid when empty (required)', () => {
      expect(new FormControl('', SchemaValidator.TYPE).hasError('required')).toBe(true);
    });

    it('is valid when set', () => {
      expect(new FormControl('SECTION', SchemaValidator.TYPE).valid).toBe(true);
    });
  });

  describe('DESCRIPTION', () => {
    it('is invalid when longer than 250 characters', () => {
      expect(new FormControl('a'.repeat(251), SchemaValidator.DESCRIPTION).hasError('maxlength')).toBe(true);
    });

    it('is valid when empty (optional)', () => {
      expect(new FormControl('', SchemaValidator.DESCRIPTION).valid).toBe(true);
    });
  });

  describe('DISPLAY_NAME', () => {
    it('is invalid with leading/trailing spaces', () => {
      expect(new FormControl(' name', SchemaValidator.DISPLAY_NAME).hasError('noSpaceAround')).toBe(true);
    });

    it('is invalid when longer than 50 characters', () => {
      expect(new FormControl('a'.repeat(51), SchemaValidator.DISPLAY_NAME).hasError('maxlength')).toBe(true);
    });

    it('is valid when empty (optional)', () => {
      expect(new FormControl('', SchemaValidator.DISPLAY_NAME).valid).toBe(true);
    });
  });

  describe('LABEL', () => {
    it('is invalid when it contains a space', () => {
      expect(new FormControl('a b', SchemaValidator.LABEL).hasError('noSpace')).toBe(true);
    });

    it('is invalid when shorter than 2 characters', () => {
      expect(new FormControl('a', SchemaValidator.LABEL).hasError('minlength')).toBe(true);
    });

    it('is valid for a well-formed label', () => {
      expect(new FormControl('label', SchemaValidator.LABEL).valid).toBe(true);
    });
  });

  describe('FIELD_NAME', () => {
    it('is invalid when empty (required)', () => {
      expect(new FormControl('', SchemaValidator.FIELD_NAME).hasError('required')).toBe(true);
    });

    it('is invalid when it does not match the JSON name pattern', () => {
      expect(new FormControl('123abc', SchemaValidator.FIELD_NAME).hasError('pattern')).toBe(true);
    });

    it('is invalid when it contains the reserved "_i18n_" marker', () => {
      expect(new FormControl('title_i18n_x', SchemaValidator.FIELD_NAME).hasError('pattern')).toBe(true);
    });

    it('is invalid when it is a reserved field name', () => {
      expect(new FormControl('_id', SchemaValidator.FIELD_NAME).hasError('reservedName')).toBe(true);
    });

    it('allows schema, since only underscore-prefixed names are internal', () => {
      expect(new FormControl('schema', SchemaValidator.FIELD_NAME).hasError('reservedName')).toBe(false);
    });

    it('is valid for a well-formed field name, up to 50 characters', () => {
      expect(new FormControl('title', SchemaValidator.FIELD_NAME).valid).toBe(true);
      expect(new FormControl('a'.repeat(50), SchemaValidator.FIELD_NAME).valid).toBe(true);
      expect(new FormControl('a'.repeat(51), SchemaValidator.FIELD_NAME).hasError('maxlength')).toBe(true);
    });
  });

  describe('FIELD_KIND', () => {
    it('is invalid when empty (required)', () => {
      expect(new FormControl('', SchemaValidator.FIELD_KIND).hasError('required')).toBe(true);
    });

    it('is valid when set', () => {
      expect(new FormControl('text', SchemaValidator.FIELD_KIND).valid).toBe(true);
    });
  });

  describe('FIELD_DISPLAY_NAME', () => {
    it('is invalid with leading/trailing spaces', () => {
      expect(new FormControl(' name', SchemaValidator.FIELD_DISPLAY_NAME).hasError('noSpaceAround')).toBe(true);
    });

    it('is invalid when longer than 50 characters', () => {
      expect(new FormControl('a'.repeat(50), SchemaValidator.FIELD_DISPLAY_NAME).valid).toBe(true);
      expect(new FormControl('a'.repeat(51), SchemaValidator.FIELD_DISPLAY_NAME).hasError('maxlength')).toBe(true);
    });
  });

  describe('FIELD_ENUM_NAME', () => {
    it('is invalid when empty (required)', () => {
      expect(new FormControl('', SchemaValidator.FIELD_ENUM_NAME).hasError('required')).toBe(true);
    });

    it('is invalid with leading/trailing spaces', () => {
      expect(new FormControl(' name', SchemaValidator.FIELD_ENUM_NAME).hasError('noSpaceAround')).toBe(true);
    });

    it('is valid for a well-formed enum name', () => {
      expect(new FormControl('Color', SchemaValidator.FIELD_ENUM_NAME).valid).toBe(true);
    });
  });

  describe('FIELD_ENUM_VALUE', () => {
    it('is invalid when empty (required)', () => {
      expect(new FormControl('', SchemaValidator.FIELD_ENUM_VALUE).hasError('required')).toBe(true);
    });

    it('is invalid when it contains a space', () => {
      expect(new FormControl('a b', SchemaValidator.FIELD_ENUM_VALUE).hasError('noSpace')).toBe(true);
    });

    it('is invalid when it does not match the enum value pattern', () => {
      expect(new FormControl('!!!', SchemaValidator.FIELD_ENUM_VALUE).hasError('pattern')).toBe(true);
    });

    it('is valid for a well-formed enum value', () => {
      expect(new FormControl('red', SchemaValidator.FIELD_ENUM_VALUE).valid).toBe(true);
    });

    it('takes a single letter and hyphens, as the server and the SDK do, but not a digit or hyphen at either end', () => {
      for (const value of ['s', 'XL', 'extra-large_2']) expect(new FormControl(value, SchemaValidator.FIELD_ENUM_VALUE).valid).toBe(true);
      for (const value of ['1st', 'last-', '_x'])
        expect(new FormControl(value, SchemaValidator.FIELD_ENUM_VALUE).hasError('pattern')).toBe(true);
    });
  });

  describe('uniqueEnumValues', () => {
    it('refuses the first value used twice, as the server does', () => {
      const values = (...list: string[]) => SchemaValidator.uniqueEnumValues(new FormControl(list.map(value => ({ name: value, value }))));
      expect(values('s', 'm', 's', 'm')).toEqual({ duplicateEnumValue: { value: 's' } });
      expect(values('s', 'm', 'l')).toBeNull();
      expect(values('', '')).toBeNull();
    });
  });

  describe('FIELD_REFERENCE_PATH', () => {
    it('is invalid with leading/trailing spaces', () => {
      expect(new FormControl(' path', SchemaValidator.FIELD_REFERENCE_PATH).hasError('noSpaceAround')).toBe(true);
    });

    it('is valid when empty (optional)', () => {
      expect(new FormControl('', SchemaValidator.FIELD_REFERENCE_PATH).valid).toBe(true);
    });
  });
});
