import { FormBuilder, Validators } from '@angular/forms';
import { describe, expect, it } from 'vitest';

import { linkDeprecation } from './link-deprecation';

describe('linkDeprecation', () => {
  const formOf = (required: boolean | null, deprecated: boolean | null, deprecatedDescription: string | null = null) => {
    const form = new FormBuilder().group({
      required: [required],
      deprecated: [deprecated],
      deprecatedDescription: [deprecatedDescription, Validators.maxLength(5)],
    });
    linkDeprecation(form);
    return form;
  };

  it('turns Required off for as long as the field is deprecated, and back to what it was', () => {
    const form = formOf(true, null);
    expect(form.controls.required.enabled).toBe(true);

    form.controls.deprecated.setValue(true);
    expect(form.controls.required.disabled).toBe(true);
    expect(form.getRawValue()).toMatchObject({ required: false, deprecated: true });
    // A second change while it is on does not forget it.
    form.controls.deprecated.setValue(true);

    form.controls.deprecated.setValue(false);
    expect(form.controls.required.enabled).toBe(true);
    expect(form.value).toEqual({ required: true, deprecated: false });
  });

  it('leaves an optional field optional', () => {
    const form = formOf(null, false);
    form.controls.deprecated.setValue(true);
    form.controls.deprecated.setValue(false);
    expect(form.value.required).toBeNull();
  });

  it('starts so for a field that is deprecated already', () => {
    const form = formOf(true, true, 'Use b');
    expect(form.controls.required.disabled).toBe(true);
    expect(form.controls.required.value).toBe(false);
    expect(form.value).toEqual({ deprecated: true, deprecatedDescription: 'Use b' });
  });

  it('has the message only while deprecated: what is typed comes back, and is not checked meanwhile', () => {
    const form = formOf(null, true);
    form.controls.deprecatedDescription.setValue('Too long');
    expect(form.valid).toBe(false);

    form.controls.deprecated.setValue(false);
    expect(form.value).not.toHaveProperty('deprecatedDescription');
    expect(form.valid).toBe(true);

    form.controls.deprecated.setValue(true);
    expect(form.value).toMatchObject({ deprecatedDescription: 'Too long' });
    expect(form.valid).toBe(false);
  });

  it('needs no Required: a schema and an enum value have none', () => {
    const form = new FormBuilder().group({ deprecated: [false], deprecatedDescription: ['Use b'] });
    linkDeprecation(form);
    expect(form.value).toEqual({ deprecated: false });
    form.controls.deprecated.setValue(true);
    expect(form.value).toEqual({ deprecated: true, deprecatedDescription: 'Use b' });
  });

  it('follows a form that is reset and filled again', () => {
    const form = new FormBuilder().group({ deprecated: [true], deprecatedDescription: ['Use b'] });
    linkDeprecation(form);
    form.reset();
    expect(form.value).toEqual({ deprecated: null });
    form.patchValue({ deprecated: true, deprecatedDescription: 'Use c' });
    expect(form.value).toEqual({ deprecated: true, deprecatedDescription: 'Use c' });
  });
});
