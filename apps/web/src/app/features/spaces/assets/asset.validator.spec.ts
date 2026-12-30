import { FormControl } from '@angular/forms';

import { AssetValidator } from './asset.validator';

describe('AssetValidator', () => {
  describe('NAME', () => {
    it('is invalid when empty (required)', () => {
      const control = new FormControl('', AssetValidator.NAME);
      expect(control.valid).toBe(false);
      expect(control.hasError('required')).toBe(true);
    });

    it('is invalid when it is only spaces (required)', () => {
      const control = new FormControl('   ', AssetValidator.NAME);
      expect(control.hasError('required')).toBe(true);
    });

    it('is valid from one character on', () => {
      expect(new FormControl('a', AssetValidator.NAME).valid).toBe(true);
    });

    it('is valid with spaces around it: the server trims them', () => {
      expect(new FormControl(' abc ', AssetValidator.NAME).valid).toBe(true);
    });

    it('is valid with 250 characters', () => {
      expect(new FormControl('a'.repeat(250), AssetValidator.NAME).valid).toBe(true);
    });

    it('is invalid when longer than 250 characters', () => {
      const control = new FormControl('a'.repeat(251), AssetValidator.NAME);
      expect(control.hasError('maxlength')).toBe(true);
    });

    it('is valid for a well-formed name', () => {
      const control = new FormControl('my-asset.png', AssetValidator.NAME);
      expect(control.valid).toBe(true);
    });
  });
});
