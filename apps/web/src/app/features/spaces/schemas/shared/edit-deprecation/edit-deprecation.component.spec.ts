import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormBuilder } from '@angular/forms';
import { describe, expect, it } from 'vitest';

import { EditDeprecationComponent } from './edit-deprecation.component';

/** An editor's page: its own view does not change when the stored schema is written into the form. */
@Component({
  template: '<ll-schema-edit-deprecation [form]="form" meaning="Not offered" />',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [EditDeprecationComponent],
})
class HostComponent {
  readonly form = inject(FormBuilder).group({ deprecated: false as boolean | null, deprecatedDescription: '' as string | null });
}

describe('EditDeprecationComponent', () => {
  it('shows and hides the message as the form is written to from outside, by a live change of the schema', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    const { form } = fixture.componentInstance;
    const element = fixture.nativeElement as HTMLElement;
    const message = () => element.querySelector('textarea');
    await fixture.whenStable();
    expect(message()).toBeNull();

    form.reset();
    form.patchValue({ deprecated: true, deprecatedDescription: 'Use card' });
    await fixture.whenStable();
    expect(message()?.value).toBe('Use card');
    expect(element.textContent).toContain('242 characters left');

    form.reset();
    await fixture.whenStable();
    expect(message()).toBeNull();
  });
});
