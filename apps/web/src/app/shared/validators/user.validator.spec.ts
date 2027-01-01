import { FormControl } from '@angular/forms';

import { UserValidator } from './user.validator';

describe('UserValidator', () => {
  it('takes no display name, one of a single character and one of up to 100', () => {
    for (const name of [null, '', '李', 'n'.repeat(100)]) {
      expect(new FormControl(name, UserValidator.DISPLAY_NAME).valid).toBe(true);
    }
    expect(new FormControl('n'.repeat(101), UserValidator.DISPLAY_NAME).hasError('maxlength')).toBe(true);
  });

  it('takes no avatar, or a full http(s) URL', () => {
    for (const url of [null, '', '  ', 'https://example.com/me.png', ' http://example.com/me.png ']) {
      expect(new FormControl(url, UserValidator.PHOTO_URL).valid).toBe(true);
    }
    for (const url of ['example.com/me.png', '/me.png', 'javascript:alert(1)', 'not a url']) {
      expect(new FormControl(url, UserValidator.PHOTO_URL).errors).toEqual({ httpUrl: true });
    }
    expect(new FormControl(`https://example.com/${'a'.repeat(2048)}`, UserValidator.PHOTO_URL).hasError('maxlength')).toBe(true);
  });
});
