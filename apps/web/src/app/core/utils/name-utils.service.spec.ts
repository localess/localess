import { NameUtils } from './name-utils.service';

describe('Test Name Utils', () => {
  it('contains spaces', () => {
    expect(NameUtils.sanitize('  no  name   ')).toEqual('noname');
  });

  describe('slug', () => {
    it('is the name in small letters, dashes for spaces, accents and reserved characters gone', () => {
      expect(NameUtils.slug('Über uns: Team')).toBe('uber-uns-team');
      expect(NameUtils.slug('2024')).toBe('2024');
    });

    it('starts and ends with a letter or digit, as a slug must', () => {
      expect(NameUtils.slug('Tips -')).toBe('tips');
      expect(NameUtils.slug('_Private_')).toBe('private');
      expect(NameUtils.slug('- - -')).toBe('');
    });

    it('is cut at 200 characters, and never ends with a dash because of it', () => {
      expect(NameUtils.slug('a'.repeat(200))).toBe('a'.repeat(200));
      expect(NameUtils.slug('a'.repeat(250))).toBe('a'.repeat(200));
      expect(NameUtils.slug(`${'a'.repeat(199)} ${'b'.repeat(40)}`)).toBe('a'.repeat(199));
    });
  });
});
