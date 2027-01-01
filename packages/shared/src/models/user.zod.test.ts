import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { EMAIL_PATTERN } from './user.model.js';
import { zEmail } from './user.zod.js';

describe('zEmail', () => {
  it('takes an address with a domain, spaces around removed', () => {
    expect(zEmail.parse(' anna.o-neil+web@mail.example.com ')).toBe('anna.o-neil+web@mail.example.com');
    for (const email of ['', 'a', 'a@', 'a@b', '@example.com', 'a b@example.com', '.a@example.com', 'a..b@example.com', 'a@example.com\nx'])
      expect(zEmail.safeParse(email).success, email).toBe(false);
  });

  it("is zod's own check: an update of zod that changes it is noticed", () => {
    expect(EMAIL_PATTERN.source.replaceAll('\\-', '-')).toBe(z.regexes.email.source.replaceAll('\\-', '-'));
  });
});
