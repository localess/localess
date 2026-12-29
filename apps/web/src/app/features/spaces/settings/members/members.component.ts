import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, Injector, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { NotificationOptions, NotificationService } from '@core/services/notification.service';
import { SpaceStore } from '@core/stores/space.store';
import { UserStore } from '@core/stores/user.store';
import { PagedList } from '@core/utils/paged-list';
import { highestRole, SpaceRole, User, UserRole } from '@localess/shared';
import { provideIcons } from '@ng-icons/core';
import { lucidePencil, lucideTrash, lucideUserPlus } from '@ng-icons/lucide';
import {
  CONFIRMATION_DIALOG_CONTENT_CLASS,
  ConfirmationDialogComponent,
  ConfirmationDialogContext,
  ConfirmationDialogResult,
} from '@shared/components/confirmation-dialog';
import { DIALOG_WIDTH_SM } from '@shared/components/dialog/dialog-width';
import { FilterToolbarValue, LlFilterToolbarImports } from '@shared/components/filter-toolbar/filter-toolbar.imports';
import { LlPaginatorImports } from '@shared/components/paginator/paginator.imports';
import { RoleLabelComponent } from '@shared/components/role-label';
import { LlTableImports, TableDataSource, TableSortState } from '@shared/components/table/table.imports';
import { managesTokens } from '@shared/models/token-reminder.model';
import { hasNoEffect, roleLabel } from '@shared/models/user-role.model';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogService } from '@spartan-ng/helm/dialog';
import { HlmIconImports } from '@spartan-ng/helm/icon';
import { HlmProgressImports } from '@spartan-ng/helm/progress';
import { HlmTooltipImports } from '@spartan-ng/helm/tooltip';
import { combineLatest, EMPTY } from 'rxjs';
import { catchError, filter, switchMap, take } from 'rxjs/operators';

import { MemberDialogComponent } from './member-dialog/member-dialog.component';
import { MemberDialogContext, MemberDialogResult } from './member-dialog/member-dialog.model';
import { MemberTokenReminderService } from './member-token-reminder.service';
import { SpaceMemberService } from './space-member.service';

/** A user of the list, with the role that counts in this space and where it comes from. */
export interface MemberRow {
  id: string;
  email: string;
  displayName?: string;
  globalRole?: UserRole;
  spaceRole?: SpaceRole;
  /** The higher of the two. */
  role: UserRole | null;
  source: 'Global role' | 'Space role';
  /** The other role, when there is one: which it is, and that it doesn't count. */
  other?: string;
  canEdit: boolean;
}

export function toMemberRow(user: User): MemberRow {
  const globalRole = user.role;
  const spaceRole = user.spaceMembers?.[0]?.role;
  const fromSpace = spaceRole !== undefined && !hasNoEffect(spaceRole, globalRole);
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    globalRole,
    spaceRole,
    role: highestRole(globalRole, spaceRole),
    source: fromSpace ? 'Space role' : 'Global role',
    ...(fromSpace && globalRole ? { other: `Global role: ${roleLabel(globalRole)}` } : {}),
    ...(!fromSpace && spaceRole ? { other: `Space role: ${roleLabel(spaceRole)}, no effect` } : {}),
    // Nothing is higher than these two in a space: there is no role to give.
    canEdit: globalRole !== 'admin' && globalRole !== 'space_admin',
  };
}

/**
 * Who may open the space, one page from the server: users with a role in it, and those with a global role, which only
 * Admin → Users changes. Reloads when a role in the space changes.
 */
@Component({
  selector: 'll-space-settings-members',
  templateUrl: './members.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    LlTableImports,
    LlPaginatorImports,
    LlFilterToolbarImports,
    HlmBadgeImports,
    HlmButtonImports,
    HlmIconImports,
    HlmProgressImports,
    HlmTooltipImports,
    RoleLabelComponent,
  ],
  providers: [provideIcons({ lucidePencil, lucideTrash, lucideUserPlus })],
})
export class MembersComponent {
  private readonly spaceMemberService = inject(SpaceMemberService);
  private readonly memberTokenReminderService = inject(MemberTokenReminderService);
  private readonly dialog = inject(HlmDialogService);
  private readonly notificationService = inject(NotificationService);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  private readonly spaceStore = inject(SpaceStore);
  private readonly userStore = inject(UserStore);

  readonly isLoading = signal(true);
  /** The page shown: paged, sorted and searched on the server. */
  readonly list = new PagedList(20);
  readonly total = signal(0);
  private readonly users = signal<User[]>([]);
  readonly dataSource = new TableDataSource<MemberRow>(
    computed(() => this.users().map(toMemberRow)),
    this.injector,
  );
  readonly displayedColumns = ['email', 'name', 'role', 'source', 'actions'];

  /** The current query's page for the selected space, again whenever either changes (and live). A failed load ends only that request. */
  constructor() {
    combineLatest([toObservable(this.spaceStore.selectedSpaceId).pipe(filter(it => it !== undefined)), toObservable(this.list.params)])
      .pipe(
        switchMap(([spaceId, params]) =>
          this.spaceMemberService.findAll(spaceId, params).pipe(
            catchError(() => {
              this.notificationService.error('Members can not be loaded.');
              this.isLoading.set(false);
              return EMPTY;
            }),
          ),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(page => {
        this.users.set(page.items);
        this.total.set(page.total);
        this.list.onLoaded(page);
        this.isLoading.set(false);
      });
  }

  /** The search box (email or display name), on the server; from the first page. */
  onFilterChange(value: FilterToolbarValue): void {
    this.list.setFilters({ search: value.search?.trim() || undefined });
  }

  onSortChange(sort: TableSortState): void {
    this.list.setSort(sort.active, sort.direction);
  }

  openAddDialog(): void {
    this.openDialog({ spaceId: this.spaceStore.selectedSpaceId()! }, 'Member has been added.');
  }

  /** Changes the role in this space, or gives one on top of the global role. */
  openEditDialog({ id, email, displayName, globalRole, spaceRole }: MemberRow): void {
    this.openDialog(
      {
        spaceId: this.spaceStore.selectedSpaceId()!,
        member: { userId: id, email, displayName, own: id === this.userStore.id(), globalRole, spaceRole },
      },
      'Member has been updated.',
    );
  }

  /** Removing a Space Admin reminds of the tokens they may still have, and leads to them afterwards. */
  openRemoveDialog(member: MemberRow): void {
    const spaceId = this.spaceStore.selectedSpaceId()!;
    const own = member.id === this.userStore.id();
    const tokensToCheck = managesTokens(member.role) && !managesTokens(member.globalRole);
    this.dialog
      .open<ConfirmationDialogResult, ConfirmationDialogContext>(ConfirmationDialogComponent, {
        context: {
          title: 'Remove Member',
          content: this.removalText(member),
          variant: 'destructive',
          ...(tokensToCheck ? { tokenReminder: this.memberTokenReminderService.find(spaceId, { ...member, own }) } : {}),
        },
        contentClass: CONFIRMATION_DIALOG_CONTENT_CLASS,
      })
      .closed$.pipe(
        take(1),
        filter(it => it || false),
        switchMap(() => this.spaceMemberService.remove(spaceId, member.id)),
      )
      .subscribe({
        next: () =>
          this.notificationService.success(
            `The space role of '${member.email}' has been removed.`,
            tokensToCheck && !own ? this.toTokens(spaceId) : undefined,
          ),
        error: () => this.notificationService.error(`The space role of '${member.email}' can not be removed.`),
      });
  }

  private openDialog(context: MemberDialogContext, done: string): void {
    this.dialog
      .open<MemberDialogResult, MemberDialogContext>(MemberDialogComponent, { context, contentClass: DIALOG_WIDTH_SM })
      .closed$.pipe(
        take(1),
        filter(it => it !== undefined),
      )
      .subscribe(({ tokensToCheck }) =>
        this.notificationService.success(done, tokensToCheck && !context.member?.own ? this.toTokens(context.spaceId) : undefined),
      );
  }

  /** The way to the space's tokens; not for one's own role, which no longer opens them. */
  private toTokens(spaceId: string): NotificationOptions {
    return { action: { type: 'route', label: 'Access Tokens', link: `/features/spaces/${spaceId}/settings/tokens` } };
  }

  /** What removing the space role leaves: the global role, or nothing. */
  private removalText({ id, email, globalRole }: MemberRow): string {
    const space = this.spaceStore.spaces().find(it => it.id === this.spaceStore.selectedSpaceId())?.name ?? 'this space';
    const own = id === this.userStore.id();
    if (globalRole) {
      const stays = `The global role stays: ${own ? 'you are' : 'they are'} ${roleLabel(globalRole)} in this space from now on.`;
      return `Remove the space role of '${email}' in '${space}'? ${stays}`;
    }
    return own
      ? `Remove yourself from '${space}'? You can no longer open this space, until someone adds you again.`
      : `Remove '${email}' from '${space}'? They can no longer open this space.`;
  }
}
