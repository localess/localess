import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormControl } from '@angular/forms';
import { roleDescription } from '@shared/models/user-role.model';

import { fromRoleValue, GlobalRoleValue, NO_ROLE, RoleSelectComponent, toRoleValue } from './role-select.component';

@Component({
  imports: [RoleSelectComponent],
  template: `
    <label for="the-role">Role</label>
    <ll-role-select [control]="control" [scope]="scope()" buttonId="the-role" [showDescription]="showDescription()" />
  `,
})
class HostComponent {
  readonly control = new FormControl<GlobalRoleValue>('viewer', { nonNullable: true });
  readonly scope = signal<'global' | 'space'>('global');
  readonly showDescription = signal(true);
}

describe('RoleSelectComponent', () => {
  async function setup(scope: 'global' | 'space' = 'global') {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.componentInstance.scope.set(scope);
    await fixture.whenStable();
    const trigger = fixture.nativeElement.querySelector('#the-role') as HTMLButtonElement;
    const options = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
    const open = async () => {
      trigger.click();
      await fixture.whenStable();
    };
    return { fixture, host: fixture.componentInstance, element: fixture.nativeElement as HTMLElement, trigger, options, open };
  }

  const nameOf = (option: HTMLElement) => document.getElementById(option.getAttribute('aria-labelledby')!)?.textContent?.trim();
  const descriptionOf = (option: HTMLElement) => document.getElementById(option.getAttribute('aria-describedby')!)?.textContent?.trim();

  it('shows the chosen role, and below it what it does', async () => {
    const { fixture, host, element, trigger } = await setup();
    expect(trigger.textContent?.trim()).toBe('Viewer');
    expect(element.textContent).toContain(roleDescription('viewer'));

    host.showDescription.set(false);
    await fixture.whenStable();
    expect(element.textContent).not.toContain(roleDescription('viewer'));
  });

  it('offers None and the five roles as global role, each named and described', async () => {
    const { options, open } = await setup();
    await open();

    expect(options().map(nameOf)).toEqual(['None', 'Viewer', 'Editor', 'Developer', 'Space Admin', 'Admin']);
    expect(options().map(descriptionOf)).toEqual(
      [null, 'viewer' as const, 'editor' as const, 'developer' as const, 'space_admin' as const, 'admin' as const].map(roleDescription),
    );
  });

  it('offers neither None nor Admin in a space', async () => {
    const { options, open } = await setup('space');
    await open();

    expect(options().map(nameOf)).toEqual(['Viewer', 'Editor', 'Developer', 'Space Admin']);
  });

  it('takes None from the keyboard too', async () => {
    const { fixture, host, trigger, open } = await setup();
    await open();
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', keyCode: 36, bubbles: true }));
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true }));
    await fixture.whenStable();

    expect(host.control.value).toBe(NO_ROLE);
    expect(trigger.textContent?.trim()).toBe('None');
  });

  it('turns None into null and back', () => {
    expect(toRoleValue(null)).toBe(NO_ROLE);
    expect(toRoleValue(undefined)).toBe(NO_ROLE);
    expect(toRoleValue('editor')).toBe('editor');
    expect(fromRoleValue(NO_ROLE)).toBeNull();
    expect(fromRoleValue('editor')).toBe('editor');
  });
});
