import { highestRole, SpaceRole, UserRole } from '@localess/shared';

/** A role as the app shows it: what to call it, its icon, and what it lets the user do (docs/frontend-permissions.md). */
export interface UserRoleOption {
  id: UserRole;
  label: string;
  icon: string;
  desc: string;
}

/** The five roles, least access first, as the role lists offer them; no role (`null`) is "None". */
export const USER_ROLE_OPTIONS: readonly UserRoleOption[] = [
  {
    id: 'viewer',
    label: 'Viewer',
    icon: 'lucideEye',
    desc: 'Reads contents, assets, translations and schemas; changes nothing.',
  },
  {
    id: 'editor',
    label: 'Editor',
    icon: 'lucidePenLine',
    desc: 'Writes and publishes: contents, assets and translations.',
  },
  {
    id: 'developer',
    label: 'Developer',
    icon: 'lucideCodeXml',
    desc: 'Everything an editor does, plus schemas, and import and export of translations.',
  },
  {
    id: 'space_admin',
    label: 'Space Admin',
    icon: 'lucideUserCog',
    desc: 'Everything a developer does, plus settings, members, tokens and webhooks of the space.',
  },
  {
    id: 'admin',
    label: 'Admin',
    icon: 'lucideShieldCheck',
    desc: 'Runs the installation: users, spaces and integrations, with full access to every space.',
  },
];

/** "None" as a global role: the user opens only the spaces they have a space role in. */
export const NO_ROLE_OPTION = {
  label: 'None',
  icon: 'lucideUserX',
  desc: 'No access, except to spaces with a space role.',
} as const;

/** The role's label, icon and description; those of `None` without one. */
export function roleOption(role: UserRole | null | undefined): Omit<UserRoleOption, 'id'> {
  return USER_ROLE_OPTIONS.find(it => it.id === role) ?? NO_ROLE_OPTION;
}

/** The label of a role, `None` without one. */
export function roleLabel(role: UserRole | null | undefined): string {
  return roleOption(role).label;
}

/** What a role lets the user do. */
export function roleDescription(role: UserRole | null | undefined): string {
  return roleOption(role).desc;
}

/** Whether a space role gives its user nothing: their global role is as high, or higher. */
export function hasNoEffect(spaceRole: SpaceRole, globalRole: UserRole | null | undefined): boolean {
  return globalRole != null && highestRole(globalRole, spaceRole) === globalRole;
}
