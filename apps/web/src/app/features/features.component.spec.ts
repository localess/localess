import { Dialog } from '@angular/cdk/dialog';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, NavigationEnd, Router } from '@angular/router';
import { roleGuard } from '@core/guards/role.guard';
import { NotificationService } from '@core/services/notification.service';
import { LocalSettingsStore } from '@core/stores/local-settings.store';
import { SpaceStore } from '@core/stores/space.store';
import { UserStore } from '@core/stores/user.store';
import { ADMINS, ANY_ROLE, SPACE_ADMINS, UserRole } from '@localess/shared';
import { HlmDialogService } from '@spartan-ng/helm/dialog';
import { of, Subject } from 'rxjs';
import { vi } from 'vitest';

import { environment } from '../../environments/environment';
import { FeaturesComponent } from './features.component';
import { WHATS_NEW } from './whats-new/whats-new.data';
import { WhatsNewDialogComponent } from './whats-new/whats-new-dialog.component';

function configureModule(overrides: {
  notifyError: ReturnType<typeof vi.fn>;
  /** What the user has already read in the What's New dialog; defaults to nothing seen yet. */
  lastSeenWhatsNewVersion?: string;
  /** When this build was made (ISO); omit for a development build. */
  buildDate?: string;
  /** What the build calls itself; package.json's version when omitted. */
  buildVersion?: string;
  /** The spaces the store holds (the space switcher's list). */
  spaces?: { id: string; name: string }[];
  /** The URL shown. */
  url?: string;
  warning?: ReturnType<typeof vi.fn>;
  /** Who may open the page shown (its route's `roleGuard`); everyone when omitted. */
  pageRoles?: readonly UserRole[];
  events?: Subject<unknown>;
}) {
  TestBed.overrideComponent(FeaturesComponent, { set: { template: '<div></div>' } });
  TestBed.configureTestingModule({
    providers: [
      { provide: NotificationService, useValue: { error: overrides.notifyError, warning: overrides.warning ?? vi.fn() } },
      provideHttpClient(),
      provideHttpClientTesting(),
      {
        provide: Router,
        useValue: {
          url: overrides.url ?? '/features/welcome',
          events: overrides.events ?? of(),
          navigate: vi.fn(),
          routerState: {
            snapshot: {
              root: {
                routeConfig: null,
                firstChild: { routeConfig: { canActivate: overrides.pageRoles ? [roleGuard(overrides.pageRoles)] : [] }, firstChild: null },
              },
            },
          },
        },
      },
      {
        provide: ActivatedRoute,
        useValue: { root: { snapshot: { data: {} }, children: [] }, snapshot: { url: [], data: {} }, children: [] },
      },
      {
        provide: SpaceStore,
        useValue: {
          selectedSpaceId: signal('space-1'),
          spaces: signal(overrides.spaces ?? []),
          loaded: signal(true),
          role: signal('admin'),
        },
      },
      { provide: UserStore, useValue: { isAuthenticated: signal(true), activeUserId: signal('u1') } },
      {
        provide: LocalSettingsStore,
        useValue: {
          settings: signal({}),
          lastSeenWhatsNewVersion: signal(overrides.lastSeenWhatsNewVersion ?? ''),
          setLastSeenWhatsNewVersion: vi.fn(),
        },
      },
    ],
  });
  const fixture = TestBed.createComponent(FeaturesComponent);
  if (overrides.buildDate) {
    fixture.componentInstance.build.set({
      version: overrides.buildVersion ?? environment.version,
      commit: 'test',
      time: overrides.buildDate,
    });
  }
  return fixture;
}

describe('FeaturesComponent: the space switcher', () => {
  const named = (names: string[]) => names.map((name, i) => ({ id: `s${i}`, name }));
  const create = (spaces: { id: string; name: string }[]) => {
    const fixture = configureModule({ notifyError: vi.fn(), spaces });
    fixture.detectChanges();
    return fixture.componentInstance;
  };

  it('offers a search box only past 10 spaces', () => {
    expect(create(named(Array.from({ length: 10 }, (_, i) => `Space ${i}`))).showSpaceSearch()).toBe(false);
    TestBed.resetTestingModule();
    expect(create(named(Array.from({ length: 11 }, (_, i) => `Space ${i}`))).showSpaceSearch()).toBe(true);
  });

  it('lists the spaces whose name holds the search, case-insensitive; all of them without one', () => {
    const component = create(named(['Marketing', 'Shop', 'Remarketing EU', 'Blog']));
    expect(component.filteredSpaces().map(it => it.name)).toEqual(['Marketing', 'Shop', 'Remarketing EU', 'Blog']);
    component.spaceSearch.set('MARK');
    expect(component.filteredSpaces().map(it => it.name)).toEqual(['Marketing', 'Remarketing EU']);
    component.spaceSearch.set('nothing like it');
    expect(component.filteredSpaces()).toEqual([]);
  });

  it('clears the search when the menu closes', () => {
    const component = create(named(['Marketing']));
    component.spaceSearch.set('mark');
    component.onSpaceMenuClosed();
    expect(component.spaceSearch()).toBe('');
  });
});

describe("FeaturesComponent: a space's sidebar", () => {
  it('lists the pages of the space, each with the roles that open it; no Tasks and no Developers group', () => {
    const fixture = configureModule({ notifyError: vi.fn() });
    fixture.detectChanges();

    expect(fixture.componentInstance.userSideMenu().map(it => [it.label, it.role])).toEqual([
      ['Dashboard', undefined],
      ['Translations', 'ANY_ROLE'],
      ['Content', 'ANY_ROLE'],
      ['Assets', 'ANY_ROLE'],
      ['Schemas', 'DEVELOPERS'],
      ['Settings', 'SPACE_ADMINS'],
    ]);
  });
});

describe('FeaturesComponent: the open space leaves the list', () => {
  const listed = [
    { id: 'space-1', name: 'One' },
    { id: 'space-2', name: 'Two' },
  ];

  function open(url: string) {
    const warning = vi.fn();
    const fixture = configureModule({ notifyError: vi.fn(), warning, spaces: listed, url });
    fixture.detectChanges();
    const store = TestBed.inject(SpaceStore) as unknown as {
      spaces: WritableSignal<{ id: string; name: string }[]>;
      selectedSpaceId: WritableSignal<string | undefined>;
      loaded: WritableSignal<boolean>;
    };
    const navigate = TestBed.inject(Router).navigate as ReturnType<typeof vi.fn>;
    return { store, navigate, warning };
  }

  it('goes to the space the store fell back to, and says why', () => {
    const { store, navigate, warning } = open('/features/spaces/space-2/contents?x=1');
    expect(navigate).not.toHaveBeenCalled();

    store.spaces.set([listed[0]]);
    TestBed.tick();

    expect(navigate).toHaveBeenCalledWith(['/features', 'spaces', 'space-1', 'dashboard']);
    expect(warning).toHaveBeenCalledTimes(1);
  });

  it('goes to Welcome when no space is left', () => {
    const { store, navigate } = open('/features/spaces/space-1/settings/general');
    store.selectedSpaceId.set(undefined);
    store.spaces.set([]);
    TestBed.tick();
    expect(navigate).toHaveBeenCalledWith(['/features', 'welcome']);
  });

  it('stays on a page of no space, and while the list is not known (signing out)', () => {
    const admin = open('/features/admin/spaces');
    admin.store.spaces.set([]);
    TestBed.tick();
    expect(admin.navigate).not.toHaveBeenCalled();
    TestBed.resetTestingModule();

    const signingOut = open('/features/spaces/space-1/dashboard');
    signingOut.store.loaded.set(false);
    signingOut.store.spaces.set([]);
    TestBed.tick();
    expect(signingOut.navigate).not.toHaveBeenCalled();
    expect(signingOut.warning).not.toHaveBeenCalled();
  });
});

describe('FeaturesComponent: the role changes on the open page', () => {
  function open(url: string, pageRoles: readonly UserRole[]) {
    const warning = vi.fn();
    const events = new Subject<unknown>();
    const spaces = [
      { id: 'space-1', name: 'One' },
      { id: 'space-2', name: 'Two' },
    ];
    configureModule({ notifyError: vi.fn(), warning, spaces, url, pageRoles, events }).detectChanges();
    const store = TestBed.inject(SpaceStore) as unknown as {
      spaces: WritableSignal<{ id: string; name: string }[]>;
      selectedSpaceId: WritableSignal<string | undefined>;
      loaded: WritableSignal<boolean>;
      role: WritableSignal<UserRole | undefined>;
    };
    const navigate = TestBed.inject(Router).navigate as ReturnType<typeof vi.fn>;
    expect(navigate).not.toHaveBeenCalled();
    return { store, navigate, warning, events };
  }

  it("leaves a page of the space the new role may not open, for the space's dashboard, and says why", () => {
    const { store, navigate, warning } = open('/features/spaces/space-1/settings/members', SPACE_ADMINS);
    store.role.set('editor');
    TestBed.tick();
    expect(navigate).toHaveBeenCalledExactlyOnceWith(['/features', 'spaces', 'space-1', 'dashboard']);
    expect(warning).toHaveBeenCalledExactlyOnceWith('Your role has changed', { description: 'You can no longer open this page.' });
  });

  it('closes the dialogs open on the page once it is left, not when the user stays with unsaved changes', async () => {
    for (const left of [true, false]) {
      const { store, navigate } = open('/features/spaces/space-1/settings/general', SPACE_ADMINS);
      const closeAll = vi.spyOn(TestBed.inject(Dialog), 'closeAll');
      navigate.mockResolvedValue(left);
      store.role.set('editor');
      TestBed.tick();
      await Promise.resolve();
      expect(closeAll).toHaveBeenCalledTimes(left ? 1 : 0);
      TestBed.resetTestingModule();
    }
  });

  it('leaves an admin page for the start page', () => {
    const { store, navigate, warning } = open('/features/admin/users', ADMINS);
    store.role.set('space_admin');
    TestBed.tick();
    expect(navigate).toHaveBeenCalledExactlyOnceWith(['/features']);
    expect(warning).toHaveBeenCalledTimes(1);
  });

  it('stays on a page the new role may open', () => {
    const { store, navigate, warning } = open('/features/spaces/space-1/contents', ANY_ROLE);
    store.role.set('viewer');
    TestBed.tick();
    expect(navigate).not.toHaveBeenCalled();
    expect(warning).not.toHaveBeenCalled();
  });

  it('is not what switching to a space with a lower role is: that navigation goes on', () => {
    const { store, navigate, warning } = open('/features/spaces/space-1/settings/general', SPACE_ADMINS);
    // `spaceSelectionGuard` selects the space while the URL is still the page left.
    store.selectedSpaceId.set('space-2');
    store.role.set('viewer');
    TestBed.tick();
    expect(navigate).not.toHaveBeenCalled();
    expect(warning).not.toHaveBeenCalled();
  });

  it('says only that the space is gone when the access to it went too, and nothing while signing out', () => {
    const gone = open('/features/spaces/space-1/settings/general', SPACE_ADMINS);
    gone.store.role.set(undefined);
    gone.store.spaces.set([]);
    TestBed.tick();
    expect(gone.warning).toHaveBeenCalledExactlyOnceWith('This space can no longer be opened', expect.anything());
    expect(gone.navigate).toHaveBeenCalledTimes(1);
    TestBed.resetTestingModule();

    const signingOut = open('/features/admin/users', ADMINS);
    signingOut.store.loaded.set(false);
    signingOut.store.role.set(undefined);
    TestBed.tick();
    expect(signingOut.navigate).not.toHaveBeenCalled();
    expect(signingOut.warning).not.toHaveBeenCalled();
  });

  it('checks a page that opened while the role changed', () => {
    const { store, navigate, events } = open('/features/spaces/space-1/settings/general', SPACE_ADMINS);
    store.role.set('editor');
    events.next(new NavigationEnd(1, '/features/spaces/space-1/settings/general', '/features/spaces/space-1/settings/general'));
    expect(navigate).toHaveBeenCalledExactlyOnceWith(['/features', 'spaces', 'space-1', 'dashboard']);
  });
});

describe('FeaturesComponent', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("opens the What's New dialog", () => {
    const fixture = configureModule({
      notifyError: vi.fn(),
    });
    fixture.detectChanges();
    const open = vi.spyOn(TestBed.inject(HlmDialogService), 'open').mockReturnValue({ closed$: of(undefined) } as never);

    fixture.componentInstance.openWhatsNew();

    expect(open).toHaveBeenCalledWith(WhatsNewDialogComponent, expect.objectContaining({ contentClass: expect.any(String) }));
  });

  const whatsNewDefaults = {
    notifyError: vi.fn(),
  };

  it('flags unseen release notes when the user has read nothing', () => {
    const fixture = configureModule({ ...whatsNewDefaults });
    fixture.detectChanges();

    expect(fixture.componentInstance.hasUnseenWhatsNew()).toBe(true);
  });

  it('does not flag release notes the user has already opened', () => {
    const fixture = configureModule({ ...whatsNewDefaults, lastSeenWhatsNewVersion: WHATS_NEW[0].version });
    fixture.detectChanges();

    expect(fixture.componentInstance.hasUnseenWhatsNew()).toBe(false);
  });

  /** An older stored version means the build shipped notes since, so the dot comes back. */
  it('flags release notes newer than the one last opened', () => {
    const fixture = configureModule({ ...whatsNewDefaults, lastSeenWhatsNewVersion: '3.0.0' });
    fixture.detectChanges();

    expect(fixture.componentInstance.hasUnseenWhatsNew()).toBe(true);
  });

  it('records the shipped notes version when the dialog is opened', () => {
    const fixture = configureModule({ ...whatsNewDefaults });
    fixture.detectChanges();
    vi.spyOn(TestBed.inject(HlmDialogService), 'open').mockReturnValue({ closed$: of(undefined) } as never);
    const store = TestBed.inject(LocalSettingsStore);

    fixture.componentInstance.openWhatsNew();

    expect(store.setLastSeenWhatsNewVersion).toHaveBeenCalledWith(WHATS_NEW[0].version);
  });

  it('names a test image and its commit', () => {
    const buildVersion = `${environment.version}-dev.20261217160258`;
    const fixture = configureModule({ ...whatsNewDefaults, buildDate: '2026-12-17T16:02:58.000Z', buildVersion });
    fixture.detectChanges();

    expect(fixture.componentInstance.versionLabel()).toBe(`${environment.version} (dev)`);
    expect(fixture.componentInstance.versionTooltip()).toBe(`Pre-release ${buildVersion}, not for production. Commit test.`);
  });

  /** `BUILD_VERSION` may be any text in a self-built image. */
  it('ignores a build that names another release', () => {
    const fixture = configureModule({ ...whatsNewDefaults, buildDate: '2026-06-01T00:00:00.000Z', buildVersion: '4.0.0' });
    fixture.detectChanges();

    expect(fixture.componentInstance.versionLabel()).toBe(environment.version);
  });

  it('says when a release was built', () => {
    const buildDate = '2026-06-01T12:00:00.000Z';
    const fixture = configureModule({ ...whatsNewDefaults, buildDate });
    fixture.detectChanges();

    const built = new Date(buildDate).toLocaleDateString();
    expect(fixture.componentInstance.versionTooltip()).toBe(`Localess ${environment.version}, built on ${built}`);
  });

  it('names only the version in a development build', () => {
    const fixture = configureModule({ ...whatsNewDefaults });
    fixture.detectChanges();

    expect(fixture.componentInstance.versionTooltip()).toBe(`Localess ${environment.version}`);
  });
});
