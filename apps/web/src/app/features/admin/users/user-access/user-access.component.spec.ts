import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SpaceStore } from '@core/stores/space.store';
import { IdName, SpaceMember, UserRole } from '@localess/shared';

import { UserAccessComponent } from './user-access.component';
import { toUserAccess, userAccessForm } from './user-access.model';

const SPACES: IdName[] = [
  { id: 'blog', name: 'Blog' },
  { id: 'shop', name: 'Shop' },
];

const member = (spaceId: string, role: SpaceMember['role']) => ({ spaceId, role }) as SpaceMember;

describe('UserAccessComponent', () => {
  async function setup(role: UserRole | null, spaceMembers: SpaceMember[] = [], userSpaces: IdName[] = []) {
    TestBed.configureTestingModule({ providers: [{ provide: SpaceStore, useValue: { spaces: signal(SPACES) } }] });
    const form = userAccessForm(role, spaceMembers);
    const fixture = TestBed.createComponent(UserAccessComponent);
    fixture.componentRef.setInput('form', form);
    fixture.componentRef.setInput('userSpaces', userSpaces);
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    const button = (text: string) => [...element.querySelectorAll('button')].find(it => it.textContent?.trim() === text)!;
    const click = async (target: HTMLButtonElement) => {
      target.click();
      await fixture.whenStable();
    };
    const choose = async (value: UserRole | 'none') => {
      form.controls.role.setValue(value);
      await fixture.whenStable();
    };
    const spaceInputs = () => [...element.querySelectorAll<HTMLInputElement>('ll-space-picker input')];
    return { fixture, form, element, button, click, choose, spaceInputs };
  }

  it('shows a row per space role, with the name of its space', async () => {
    const { spaceInputs } = await setup('viewer', [member('shop', 'editor'), member('blog', 'developer')]);

    expect(spaceInputs().map(it => it.value)).toEqual(['Shop', 'Blog']);
  });

  it('names a space the store does not list', async () => {
    const { spaceInputs } = await setup(null, [member('gone', 'editor')], [{ id: 'gone', name: 'Failed import' }]);

    expect(spaceInputs().map(it => it.value)).toEqual(['Failed import']);
  });

  it('says which space roles have no effect, as the global role changes', async () => {
    const { element, choose } = await setup('viewer', [member('shop', 'viewer'), member('blog', 'editor')]);
    const notes = () => element.textContent?.match(/No effect: the global role [\w ]+ already gives as much\./g) ?? [];
    expect(notes()).toEqual(['No effect: the global role Viewer already gives as much.']);

    await choose('developer');
    expect(notes()).toHaveLength(2);

    await choose('none');
    expect(notes()).toEqual([]);
  });

  it('adds a row, which needs a space before the form is valid, and removes one', async () => {
    const { form, element, button, click } = await setup(null);

    await click(button('Add space'));
    expect(form.valid).toBe(false);
    expect(toUserAccess(form).spaceMembers).toEqual([]);

    form.controls.spaceMembers.at(0).controls.spaceId.setValue('shop');
    expect(form.valid).toBe(true);
    expect(toUserAccess(form)).toEqual({ role: null, spaceMembers: [{ spaceId: 'shop', role: 'editor' }] });

    await click(element.querySelector<HTMLButtonElement>('[aria-label="Remove space role"]')!);
    expect(toUserAccess(form).spaceMembers).toEqual([]);
  });

  it('offers no more rows than there are spaces', async () => {
    const { button, click } = await setup(null, [member('shop', 'editor')]);
    expect(button('Add space').disabled).toBe(false);

    await click(button('Add space'));
    expect(button('Add space').disabled).toBe(true);
  });

  it('an admin: hides the space roles and keeps them, without the rows that name no space', async () => {
    const { form, element, button, click, choose, spaceInputs } = await setup('viewer', [member('shop', 'editor')]);
    await click(button('Add space'));
    expect(form.valid).toBe(false);

    await choose('admin');

    expect(spaceInputs()).toHaveLength(0);
    expect(element.textContent).toContain('An admin has full access to every space.');
    expect(element.textContent).toContain('Their space roles are kept');
    expect(form.valid).toBe(true);
    expect(toUserAccess(form)).toEqual({ role: 'admin', spaceMembers: [{ spaceId: 'shop', role: 'editor' }] });
  });
});
