import { Dialog } from '@angular/cdk/dialog';
import { BreakpointObserver } from '@angular/cdk/layout';
import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, Signal, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, NavigationEnd, Router, RouterModule } from '@angular/router';
import { AppConfigService } from '@core/api/app-config.service';
import { isPageAllowed } from '@core/guards/role.guard';
import { AuthApiService } from '@core/services/auth-api.service';
import { NotificationService } from '@core/services/notification.service';
import { TabActivityService } from '@core/services/tab-activity.service';
import { TaskNotifierService } from '@core/services/task-notifier.service';
import { LocalSettingsStore } from '@core/stores/local-settings.store';
import { SpaceStore } from '@core/stores/space.store';
import { UserStore } from '@core/stores/user.store';
import { searchMatcher } from '@core/utils/search-matcher';
import { IdName, RoleListName } from '@localess/shared';
import { IconType, provideIcons } from '@ng-icons/core';
import {
  lucideBadgeInfo,
  lucideBookOpen,
  lucideChevronDown,
  lucideChevronsUpDown,
  lucideCircleQuestionMark,
  lucideCode,
  lucideDot,
  lucideEarth,
  lucideExternalLink,
  lucideGalleryHorizontal,
  lucideGauge,
  lucideHeartHandshake,
  lucideImage,
  lucideLanguages,
  lucideLifeBuoy,
  lucideLogOut,
  lucideMoon,
  lucidePlus,
  lucideSend,
  lucideSettings,
  lucideShieldCheck,
  lucideSparkles,
  lucideSun,
  lucideToyBrick,
  lucideUserCircle,
  lucideUsers,
} from '@ng-icons/lucide';
import { tablerSpaces } from '@ng-icons/tabler-icons';
import { InstanceLabelComponent } from '@shared/components/instance-label';
import { LogoComponent } from '@shared/components/logo';
import { TranslateLocaleProgressComponent } from '@shared/components/translate-locale-progress';
import { BreadcrumbItem } from '@shared/models/breadcrumb.model';
import { releaseOf, shortVersion } from '@shared/models/version.model';
import { HasRolePipe } from '@shared/pipes/has-role.pipe';
import { HlmAvatarImports } from '@spartan-ng/helm/avatar';
import { HlmBreadcrumbImports } from '@spartan-ng/helm/breadcrumb';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogService } from '@spartan-ng/helm/dialog';
import { HlmDropdownMenuImports } from '@spartan-ng/helm/dropdown-menu';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmIconImports } from '@spartan-ng/helm/icon';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmSeparatorImports } from '@spartan-ng/helm/separator';
import { HlmSheetImports } from '@spartan-ng/helm/sheet';
import { HlmSidebarImports, HlmSidebarService } from '@spartan-ng/helm/sidebar';
import { HlmSwitchImports } from '@spartan-ng/helm/switch';
import { HlmTooltipImports } from '@spartan-ng/helm/tooltip';
import { filter } from 'rxjs';

import { buildInfo } from '../../environments/build-info';
import { environment } from '../../environments/environment';
import { WHATS_NEW } from './whats-new/whats-new.data';
import { isVersionNewer, WHATS_NEW_DIALOG_CONTENT_CLASS } from './whats-new/whats-new.model';
import { WhatsNewDialogComponent } from './whats-new/whats-new-dialog.component';

interface SideMenuItem {
  icon: IconType;
  link: string;
  label: string;
  /** The link's accessible name when `label` alone is ambiguous (it contains `label`, as WCAG's label-in-name asks). */
  ariaLabel?: string;
  /** Who sees it (`roles.ts` of @localess/shared); none: everyone signed in. */
  role?: RoleListName;
  color?: 'primary';
}

/** A window narrower than this collapses the sidebar to its icons. */
const SIDEBAR_COLLAPSE_QUERY = '(max-width: 1023.98px)';
/** Set while the sidebar is collapsed because the window is narrow (not by the user). */
const SIDEBAR_AUTO_COLLAPSED_KEY = 'll-sidebar-auto-collapsed';

@Component({
  selector: 'll-features',
  templateUrl: './features.component.html',
  styleUrl: './features.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    InstanceLabelComponent,
    RouterModule,
    HasRolePipe,
    CommonModule,
    LogoComponent,
    TranslateLocaleProgressComponent,
    HlmSidebarImports,
    HlmIconImports,
    HlmTooltipImports,
    HlmDropdownMenuImports,
    HlmInputImports,
    HlmAvatarImports,
    HlmButtonImports,
    HlmSeparatorImports,
    HlmBreadcrumbImports,
    HlmSheetImports,
    HlmFieldImports,
    HlmSwitchImports,
    ReactiveFormsModule,
  ],
  providers: [
    provideIcons({
      lucideGauge,
      lucideLanguages,
      lucideGalleryHorizontal,
      lucideImage,
      lucideToyBrick,
      lucideSettings,
      lucideUsers,
      tablerSpaces,
      lucideChevronsUpDown,
      lucideChevronDown,
      lucideLogOut,
      lucideUserCircle,
      lucideShieldCheck,
      lucideBookOpen,
      lucideSend,
      lucideCircleQuestionMark,
      lucideHeartHandshake,
      lucideEarth,
      lucideLifeBuoy,
      lucideExternalLink,
      lucidePlus,
      lucideMoon,
      lucideSun,
      lucideCode,
      lucideBadgeInfo,
      lucideDot,
      lucideSparkles,
    }),
  ],
})
export class FeaturesComponent {
  private readonly router = inject(Router);
  private readonly authApi = inject(AuthApiService);
  private route = inject(ActivatedRoute);
  private readonly hlmDialog = inject(HlmDialogService);
  private readonly cdkDialog = inject(Dialog);
  private readonly notificationService = inject(NotificationService);
  public readonly sidebarService = inject(HlmSidebarService);
  private readonly breakpoints = inject(BreakpointObserver);
  /** Whether the window is narrow (`SIDEBAR_COLLAPSE_QUERY`). */
  private readonly narrowWindow = signal(false);
  public readonly spaceStore = inject(SpaceStore);
  public readonly userStore = inject(UserStore);
  public readonly localeSettingsStore = inject(LocalSettingsStore);
  private readonly appConfig = inject(AppConfigService);
  /** The installation's label (LOCALESS_INSTANCE_NAME / LOCALESS_INSTANCE_COLOR), when it has one. */
  readonly instanceLabel = computed(() => this.appConfig.config().instance);

  // Settings
  isDebug = environment.debug;
  showDebugSettings = signal(false);

  /** Undefined in a development build. */
  build = signal(buildInfo);

  /** A test image is `5.0.0-dev.<date>`; what a self-built one calls itself counts only when it leads to this release. */
  version = computed(() => {
    const built = this.build()?.version;
    return built && releaseOf(built) === releaseOf(environment.version) ? built : environment.version;
  });
  versionLabel = computed(() => shortVersion(this.version()));
  isPreRelease = computed(() => this.version() !== releaseOf(this.version()));

  versionTooltip = computed(() => {
    const build = this.build();
    if (this.isPreRelease()) {
      return `Pre-release ${this.version()}, not for production.${build ? ` Commit ${build.commit.slice(0, 7)}.` : ''}`;
    }
    return `Localess ${this.version()}${build ? `, built on ${new Date(build.time).toLocaleDateString()}` : ''}`;
  });

  /**
   * Whether this build ships release notes the user has not opened yet. Keyed on the notes that
   * shipped rather than on the deployed build, so a patch release with nothing to say stays quiet.
   */
  hasUnseenWhatsNew = computed(() => isVersionNewer(WHATS_NEW[0].version, this.localeSettingsStore.lastSeenWhatsNewVersion()));

  userSideMenu: Signal<SideMenuItem[]> = computed(() => {
    const selectedSpaceId = this.spaceStore.selectedSpaceId();
    console.log('User Side Menu Computed : Selected Space Id :', selectedSpaceId);
    console.log('User Side Menu Computed : User Role :', this.spaceStore.role());
    if (selectedSpaceId) {
      return [
        { link: `spaces/${selectedSpaceId}/dashboard`, label: 'Dashboard', icon: 'lucideGauge' },
        {
          link: `spaces/${selectedSpaceId}/translations`,
          label: 'Translations',
          icon: 'lucideLanguages',
          role: 'ANY_ROLE',
        },
        {
          link: `spaces/${selectedSpaceId}/contents`,
          label: 'Content',
          icon: 'lucideGalleryHorizontal',
          role: 'ANY_ROLE',
        },
        { link: `spaces/${selectedSpaceId}/assets`, label: 'Assets', icon: 'lucideImage', role: 'ANY_ROLE' },
        { link: `spaces/${selectedSpaceId}/schemas`, label: 'Schemas', icon: 'lucideToyBrick', role: 'DEVELOPERS' },
        {
          link: `spaces/${selectedSpaceId}/settings`,
          label: 'Settings',
          icon: 'lucideSettings',
          role: 'SPACE_ADMINS',
        },
      ];
    } else {
      return [];
    }
  });

  adminSideMenu: SideMenuItem[] = [
    { link: 'admin/users', label: 'Users', icon: 'lucideUsers', role: 'ADMINS' },
    { link: 'admin/spaces', label: 'Spaces', icon: 'tablerSpaces', role: 'ADMINS' },
    { link: 'admin/settings', label: 'Settings', ariaLabel: 'Admin Settings', icon: 'lucideSettings', role: 'ADMINS' },
  ];

  communitySideMenu: SideMenuItem[] = [
    { link: 'https://localess.app', label: 'Visit Localess.app', icon: 'lucideEarth' },
    { link: 'https://localess.app/docs', label: 'Documentation', icon: 'lucideBookOpen' },
    { link: 'https://github.com/localess/localess', label: 'Code', icon: 'lucideCode' },
    { link: 'https://github.com/localess/localess/issues', label: 'Feedback', icon: 'lucideSend' },
  ];

  private destroyRef = inject(DestroyRef);

  breadcrumbs = signal<BreadcrumbItem[]>([]);

  constructor() {
    // A task the user started tells its end wherever they are.
    inject(TaskNotifierService).start();
    // ... and swaps the browser tab's icon, with its progress in the title, until it ends.
    inject(TabActivityService).start();
    // An admin connecting or disconnecting an integration shows or hides Translate and Unsplash without a reload.
    const configWatch = this.appConfig.watch();
    this.destroyRef.onDestroy(() => configWatch.unsubscribe());
    // Below 1024px the sidebar collapses to its icons, leaving the page room; a wider window opens it again, unless
    // the user had collapsed it themselves. Who collapsed it is kept in localStorage: Spartan's cookie keeps only
    // "closed", so after a reload in a narrow window the app could not tell. (Spartan's mobile overlay starts at 768px.)
    this.breakpoints
      .observe(SIDEBAR_COLLAPSE_QUERY)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ matches }) => {
        this.narrowWindow.set(matches);
        if (matches && this.sidebarService.open()) {
          this.sidebarService.setOpen(false);
          localStorage.setItem(SIDEBAR_AUTO_COLLAPSED_KEY, 'true');
        } else if (!matches && localStorage.getItem(SIDEBAR_AUTO_COLLAPSED_KEY)) {
          localStorage.removeItem(SIDEBAR_AUTO_COLLAPSED_KEY);
          if (!this.sidebarService.open()) this.sidebarService.setOpen(true);
        }
      });
    // Opened by the user in a narrow window: theirs from now on, not to be restored or collapsed for them.
    effect(() => {
      if (this.sidebarService.open() && this.narrowWindow()) localStorage.removeItem(SIDEBAR_AUTO_COLLAPSED_KEY);
    });

    effect(async () => {
      if (!this.userStore.isAuthenticated()) {
        await this.router.navigate(['auth', 'login']);
      }
    });

    // The open space left the list: deleted, or the user's access taken away. Its page can load nothing any more, so the
    // app goes to the space the store fell back to, or to Welcome. (A link to such a space: `spaceSelectionGuard`.)
    effect(() => {
      const spaces = this.spaceStore.spaces();
      if (!this.spaceStore.loaded()) return;
      untracked(() => {
        const openSpaceId = this.openSpaceId();
        if (!openSpaceId || spaces.some(it => it.id === openSpaceId)) return;
        this.notificationService.warning('This space can no longer be opened', {
          description: 'It was deleted, or your access to it was taken away.',
        });
        const next = this.spaceStore.selectedSpaceId();
        void this.leavePage(next ? ['/features', 'spaces', next, 'dashboard'] : ['/features', 'welcome']);
      });
    });

    // The user's role was lowered: guards run only when a page is opened, so the open one is checked again.
    effect(() => {
      this.spaceStore.role();
      this.spaceStore.loaded();
      untracked(() => this.leaveRefusedPage());
    });

    this.router.events
      .pipe(
        filter(event => event instanceof NavigationEnd),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => {
        // The role may have changed between the page's guard and here.
        this.leaveRefusedPage();
        const breadcrumbs = this.buildBreadcrumbs(this.route);
        this.breadcrumbs.set(breadcrumbs);
      });
  }

  /** The page is not for the role the user has now: to the space's dashboard, or, outside a space, to the start page. */
  private leaveRefusedPage(): void {
    if (!this.spaceStore.loaded()) return;
    const openSpaceId = this.openSpaceId();
    // Another space is selected: the user is on the way there, and its guards decide. Or the open one left the list (above).
    if (openSpaceId && openSpaceId !== this.spaceStore.selectedSpaceId()) return;
    if (openSpaceId && !this.spaceStore.spaces().some(it => it.id === openSpaceId)) return;
    if (isPageAllowed(this.router.routerState.snapshot.root, this.spaceStore.role())) return;
    this.notificationService.warning('Your role has changed', { description: 'You can no longer open this page.' });
    void this.leavePage(openSpaceId ? ['/features', 'spaces', openSpaceId, 'dashboard'] : ['/features']);
  }

  /** Goes to `commands` without the user having asked: a dialog open on the page would stay over the next one. */
  private async leavePage(commands: string[]): Promise<void> {
    // Not when they chose to stay, with unsaved changes.
    if (await this.router.navigate(commands)) this.cdkDialog.closeAll();
  }

  /** The space of the page shown, by its URL; `undefined` outside a space. */
  private openSpaceId(): string | undefined {
    return /^\/features\/spaces\/([^/?#]+)/.exec(this.router.url)?.[1];
  }

  /** What is typed in the space switcher's search box (shown past 10 spaces). */
  readonly spaceSearch = signal('');
  readonly showSpaceSearch = computed(() => this.spaceStore.spaces().length > 10);
  /** The switcher's spaces: those whose name holds the search, ignoring case and diacritics; all of them without one. */
  readonly filteredSpaces = computed(() => {
    const matches = searchMatcher(this.spaceSearch());
    const spaces = this.spaceStore.spaces();
    return matches ? spaces.filter(it => matches(it.name)) : spaces;
  });

  onSpaceMenuClosed(): void {
    this.spaceSearch.set('');
  }

  /** The URL selects the space (see `spaceSelectionGuard`), so an unsaved-changes prompt can still cancel it. */
  onSpaceSelection(space: IdName): void {
    this.router.navigate(['features', 'spaces', space.id, 'dashboard']);
  }

  onLogoutClick(): void {
    // Signed out locally even if the request fails: the cookie is HttpOnly, the session expires anyway.
    this.authApi.logout().subscribe({ complete: () => this.userStore.signedOut(), error: () => this.userStore.signedOut() });
  }

  /** Release notes ship with the build, so the dialog needs no context of its own. */
  openWhatsNew(): void {
    this.hlmDialog.open(WhatsNewDialogComponent, { contentClass: WHATS_NEW_DIALOG_CONTENT_CLASS });
    // Recorded on open rather than on close: the notes are on screen either way, and a user who
    // dismisses with Escape has still seen them.
    this.localeSettingsStore.setLastSeenWhatsNewVersion(WHATS_NEW[0].version);
  }

  openNewTab(link: string): void {
    window.open(link);
  }

  switchTheme() {
    this.localeSettingsStore.setTheme(this.localeSettingsStore.theme() === 'dark' ? 'light' : 'dark');
  }

  private buildBreadcrumbs(route: ActivatedRoute): BreadcrumbItem[] {
    const breadcrumbs: BreadcrumbItem[] = [];
    // Every route's segments count, not only the ones with a breadcrumb: `spaces/:spaceId` has none,
    // yet its segments belong in the links of the routes below it.
    const pathSegments: string[] = [];
    let currentRoute: ActivatedRoute | null = route;
    while (currentRoute) {
      pathSegments.push(...currentRoute.snapshot.url.map(segment => segment.path));
      if (currentRoute.routeConfig && currentRoute.routeConfig.data && currentRoute.routeConfig.data['breadcrumb']) {
        const currentItem = currentRoute.routeConfig.data['breadcrumb'] as BreadcrumbItem | undefined;
        if (currentItem) {
          if (currentItem.route) {
            // If route is defined in breadcrumb data, use it
            breadcrumbs.push(currentItem);
          } else {
            // Otherwise, build the route from the path so far
            breadcrumbs.push({ ...currentItem, route: pathSegments.join('/') });
          }
        }
      }
      currentRoute = currentRoute.firstChild;
    }
    return breadcrumbs;
  }
}
