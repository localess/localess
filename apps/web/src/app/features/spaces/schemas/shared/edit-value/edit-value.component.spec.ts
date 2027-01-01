import { TestBed } from '@angular/core/testing';
import { FormBuilder } from '@angular/forms';

import { EditValueComponent } from './edit-value.component';

describe('EditValueComponent', () => {
  it('accepts the given form group as input', () => {
    TestBed.overrideComponent(EditValueComponent, { set: { template: '<div></div>' } });
    const fb = TestBed.inject(FormBuilder);
    const group = fb.group({ name: [''], value: [''] });

    const fixture = TestBed.createComponent(EditValueComponent);
    fixture.componentRef.setInput('form', group);
    fixture.detectChanges();

    expect(fixture.componentInstance.form()).toBe(group);
  });

  it('deprecates the value, with a message for editors', () => {
    const fb = TestBed.inject(FormBuilder);
    const group = fb.group({ name: ['Blue'], value: ['blue'], deprecated: [false], deprecatedDescription: ['Use Navy'] });
    const fixture = TestBed.createComponent(EditValueComponent);
    fixture.componentRef.setInput('form', group);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('#deprecatedDescription')).toBeNull();

    host.querySelector<HTMLElement>('hlm-switch:has(#deprecated) button, button#deprecated')!.click();
    fixture.detectChanges();

    expect(group.value.deprecated).toBe(true);
    expect(host.querySelector<HTMLTextAreaElement>('#deprecatedDescription')?.value).toBe('Use Navy');
  });
});
