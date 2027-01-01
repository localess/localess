import { FormControl } from '@angular/forms';

import { LabelValidator } from './label.validator';

describe('LabelValidator', () => {
  it('refuses spaces, fewer than 2 or more than 50 characters, and a label already added', () => {
    expect(LabelValidator.error('a b', [])).toBe('A label can not contain spaces.');
    expect(LabelValidator.error('a', [])).toBe('A label needs at least 2 characters.');
    expect(LabelValidator.error('x'.repeat(51), [])).toBe('A label can have at most 50 characters.');
    expect(LabelValidator.error('ui', ['ui'])).toBe("'ui' is already added.");
  });

  it('accepts a well-formed new label', () => {
    expect(LabelValidator.error('label', ['other'])).toBeUndefined();
  });

  it('names the label of a list that has to go: one stored before the limits were the same everywhere', () => {
    const errors = (labels: unknown) => new FormControl(labels, LabelValidator.LIST).errors;
    for (const labels of [null, [], ['ui', 'l'.repeat(50)]]) expect(errors(labels)).toBeNull();
    expect(errors(['ui', 'two words', 'x'])).toEqual({ label: { label: 'two words', message: 'A label can not contain spaces.' } });
    expect(errors(Array.from({ length: 101 }, (_, i) => `label-${i}`))).toHaveProperty('maxlength');
  });
});
