import { FormArray, FormControl, FormGroup, Validators } from '@angular/forms';
import { SpaceMember, SpaceRole, UserRole, UserUpdate } from '@localess/shared';
import { fromRoleValue, GlobalRoleValue, toRoleValue } from '@shared/components/role-select';

/** One space role: `spaceId` is `null` until a space is picked. */
export type SpaceRoleForm = FormGroup<{ spaceId: FormControl<string | null>; role: FormControl<SpaceRole> }>;

/** What a user may do, as both dialogs edit it. */
export type UserAccessForm = FormGroup<{ role: FormControl<GlobalRoleValue>; spaceMembers: FormArray<SpaceRoleForm> }>;

export function spaceRoleForm(spaceId: string | null = null, role: SpaceRole = 'editor'): SpaceRoleForm {
  return new FormGroup({
    spaceId: new FormControl(spaceId, Validators.required),
    role: new FormControl(role, { nonNullable: true }),
  });
}

export function userAccessForm(role?: UserRole | null, spaceMembers: readonly SpaceMember[] = []): UserAccessForm {
  return new FormGroup({
    role: new FormControl(toRoleValue(role), { nonNullable: true }),
    spaceMembers: new FormArray(spaceMembers.map(it => spaceRoleForm(it.spaceId, it.role))),
  });
}

/** The form as the API takes it: None as `null`, without rows that name no space yet. */
export function toUserAccess(form: UserAccessForm): Required<UserUpdate> {
  const { role, spaceMembers } = form.getRawValue();
  return {
    role: fromRoleValue(role),
    spaceMembers: spaceMembers.flatMap(it => (it.spaceId ? [{ spaceId: it.spaceId, role: it.role }] : [])),
  };
}
