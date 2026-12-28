import { DIALOG_DATA } from '@angular/cdk/dialog';
import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { NotificationService } from '@core/services/notification.service';
import { BrnDialogRef } from '@spartan-ng/brain/dialog';
import { of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';

import { MemberTokenReminderService } from '../member-token-reminder.service';
import { SpaceMemberService } from '../space-member.service';
import { MemberDialogComponent } from './member-dialog.component';
import { MemberDialogContext } from './member-dialog.model';

describe('MemberDialogComponent', () => {
  function setup(member?: MemberDialogContext['member']) {
    const close = vi.fn();
    const create = vi.fn().mockReturnValue(of({}));
    const update = vi.fn().mockReturnValue(of({}));
    const error = vi.fn();
    const findReminder = vi.fn().mockReturnValue(of({ title: 'Tokens of this space keep working.', text: 'x' }));
    TestBed.configureTestingModule({
      providers: [
        { provide: DIALOG_DATA, useValue: { spaceId: 'space-1', ...(member ? { member } : {}) } },
        { provide: BrnDialogRef, useValue: { close } },
        { provide: SpaceMemberService, useValue: { create, update } },
        { provide: MemberTokenReminderService, useValue: { find: findReminder } },
        { provide: NotificationService, useValue: { error } },
      ],
    });
    const fixture = TestBed.createComponent(MemberDialogComponent);
    fixture.detectChanges();
    return { fixture, component: fixture.componentInstance, close, create, update, error, findReminder };
  }

  const refusal = (status: number, message: string) => throwError(() => new HttpErrorResponse({ status, error: { message, status } }));

  it('adds someone by their email, as Editor unless chosen otherwise', () => {
    const { component, create, close } = setup();
    expect(component.form.valid).toBe(false);

    component.form.controls.email.setValue('new@example.com');
    component.save();

    expect(create).toHaveBeenCalledWith('space-1', { email: 'new@example.com', role: 'editor' });
    expect(close).toHaveBeenCalledWith({ tokensToCheck: false });
  });

  it('stays open and says that nobody has the email, until it is changed', () => {
    const { fixture, component, create, close, error } = setup();
    create.mockReturnValue(refusal(404, 'No user has this email'));
    component.form.controls.email.setValue('nobody@example.com');

    component.save();
    fixture.detectChanges();

    expect(close).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(component.saving()).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('No user has this email. An admin can add them in Admin → Users.');

    component.form.controls.email.setValue('somebody@example.com');
    expect(component.emailError()).toBeUndefined();
  });

  it('says that the user has a role in the space already', () => {
    const { component, create } = setup();
    create.mockReturnValue(refusal(409, 'This user already has a role in this space'));
    component.form.controls.email.setValue('member@example.com');

    component.save();

    expect(component.emailError()).toBe('This user already has a role in this space.');
  });

  it('tells any other failure as such: not every 404 is about the email', () => {
    const { component, create, error } = setup();
    create.mockReturnValue(refusal(404, 'Space not found'));
    component.form.controls.email.setValue('new@example.com');

    component.save();

    expect(component.emailError()).toBeUndefined();
    expect(error).toHaveBeenCalledWith('Member can not be added.');
  });

  it('sends one request while the first is on its way', () => {
    const { component, create } = setup();
    create.mockReturnValue(new Subject());
    component.form.controls.email.setValue('new@example.com');

    component.save();
    component.save();

    expect(create).toHaveBeenCalledTimes(1);
  });

  it('changes the role of a member', () => {
    const { component, create, update, close } = setup({ userId: 'u1', email: 'member@example.com', spaceRole: 'viewer' });
    expect(component.form.controls.role.value).toBe('viewer');

    component.form.controls.role.setValue('developer');
    component.save();

    expect(update).toHaveBeenCalledWith('space-1', 'u1', { role: 'developer' });
    expect(create).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledWith({ tokensToCheck: false });
  });

  it('gives a user with a global role a higher one in the space, starting with the next', () => {
    const { fixture, component, create } = setup({ userId: 'u1', email: 'member@example.com', globalRole: 'editor' });
    expect(component.form.controls.role.value).toBe('developer');
    expect(fixture.nativeElement.textContent).toContain('The global role gives Editor here. The higher of the two applies.');

    component.save();

    expect(create).toHaveBeenCalledWith('space-1', { email: 'member@example.com', role: 'developer' });
  });

  it('says when the space role has no effect', () => {
    const { fixture } = setup({ userId: 'u1', email: 'member@example.com', globalRole: 'editor', spaceRole: 'viewer' });

    expect(fixture.nativeElement.textContent).toContain('No effect: the global role Editor already gives as much.');
  });

  it('reminds of the tokens as soon as a Space Admin is to become less', () => {
    const { fixture, component, close, findReminder } = setup({
      userId: 'u1',
      email: 'member@example.com',
      globalRole: 'viewer',
      spaceRole: 'space_admin',
    });
    const reminder = () => (fixture.nativeElement as HTMLElement).querySelector('ll-token-reminder');
    expect(findReminder).toHaveBeenCalledWith('space-1', expect.objectContaining({ id: 'u1', email: 'member@example.com' }));
    expect(reminder()).toBeNull();

    component.form.controls.role.setValue('editor');
    fixture.detectChanges();
    expect(reminder()?.textContent).toContain('Tokens of this space keep working.');

    component.form.controls.role.setValue('space_admin');
    fixture.detectChanges();
    expect(reminder()).toBeNull();

    component.form.controls.role.setValue('editor');
    component.save();
    expect(close).toHaveBeenCalledWith({ tokensToCheck: true });
  });

  it('asks for no tokens of anyone else', () => {
    expect(setup().findReminder).not.toHaveBeenCalled();
    TestBed.resetTestingModule();
    expect(setup({ userId: 'u1', email: 'member@example.com', spaceRole: 'developer' }).findReminder).not.toHaveBeenCalled();
  });

  it('notifies a failed change', () => {
    const { component, update, close, error } = setup({ userId: 'u1', email: 'member@example.com', spaceRole: 'viewer' });
    update.mockReturnValue(refusal(404, 'Member not found'));

    component.save();

    expect(error).toHaveBeenCalledWith('Member can not be updated.');
    expect(close).not.toHaveBeenCalled();
  });
});
