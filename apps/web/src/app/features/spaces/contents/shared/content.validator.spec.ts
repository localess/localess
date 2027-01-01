import { FormControl } from '@angular/forms';

import { ContentValidator } from './content.validator';

describe('ContentValidator', () => {
  describe('NAME', () => {
    it('is invalid when empty (required)', () => {
      expect(new FormControl('', ContentValidator.NAME).hasError('required')).toBe(true);
    });

    it('takes one character, up to 250', () => {
      expect(new FormControl('a', ContentValidator.NAME).valid).toBe(true);
      expect(new FormControl('a'.repeat(250), ContentValidator.NAME).valid).toBe(true);
      expect(new FormControl('a'.repeat(251), ContentValidator.NAME).hasError('maxlength')).toBe(true);
    });

    it('is invalid with leading/trailing spaces', () => {
      expect(new FormControl('ab ', ContentValidator.NAME).hasError('noSpaceAround')).toBe(true);
    });

    it('is valid for a well-formed name', () => {
      expect(new FormControl('My Content', ContentValidator.NAME).valid).toBe(true);
    });
  });

  describe('SLUG', () => {
    it('is invalid when empty (required)', () => {
      expect(new FormControl('', ContentValidator.SLUG).hasError('required')).toBe(true);
    });

    it('is invalid when it contains a space', () => {
      expect(new FormControl('my slug', ContentValidator.SLUG).hasError('noSpace')).toBe(true);
    });

    it('is invalid when it does not match the URL slug pattern', () => {
      expect(new FormControl('My_Slug!', ContentValidator.SLUG).hasError('pattern')).toBe(true);
    });

    it.each(['my-slug_123', '2024', '3d-models', 'myPost', 'MyPost', 'a', '1'])('takes %s', slug => {
      expect(new FormControl(slug, ContentValidator.SLUG).valid).toBe(true);
    });

    it.each(['-post', '_post', 'post-', 'post_', '-', 'a/b', 'a.b', 'größe'])('refuses %s', slug => {
      expect(new FormControl(slug, ContentValidator.SLUG).hasError('pattern')).toBe(true);
    });

    it('takes at most what the server takes: 200 characters', () => {
      expect(new FormControl('s'.repeat(200), ContentValidator.SLUG).valid).toBe(true);
      expect(new FormControl('s'.repeat(201), ContentValidator.SLUG).hasError('maxlength')).toBe(true);
    });
  });

  describe('safeUrl', () => {
    const check = (value: unknown) => ContentValidator.safeUrl(new FormControl(value));

    it('refuses a URL that runs script, however its scheme is written', () => {
      expect(check('javascript:alert(1)')).toEqual({ unsafeUrl: { scheme: 'javascript' } });
      expect(check(' JavaScript:alert(1)')).toEqual({ unsafeUrl: { scheme: 'javascript' } });
      expect(check('java\tscript:alert(1)')).toEqual({ unsafeUrl: { scheme: 'javascript' } });
      expect(check('data:text/html,<script>alert(1)</script>')).toEqual({ unsafeUrl: { scheme: 'data' } });
      expect(check('vbscript:msgbox')).toEqual({ unsafeUrl: { scheme: 'vbscript' } });
    });

    it('takes web, mail and phone links, paths, anchors, a document id and no value', () => {
      for (const value of ['https://localess.org', 'mailto:a@b.c', 'tel:+1', '/about', '#top', '?q=1', '0190a1b2-c3d4', '', null]) {
        expect(check(value)).toBeNull();
      }
    });
  });

  describe('SCHEMA', () => {
    it('is invalid when empty (required)', () => {
      expect(new FormControl('', ContentValidator.SCHEMA).hasError('required')).toBe(true);
    });

    it('is valid when a schema id is set', () => {
      expect(new FormControl('MySchema', ContentValidator.SCHEMA).valid).toBe(true);
    });
  });
});
