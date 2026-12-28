import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { NotificationService } from '@core/services/notification.service';
import { LocalSettingsStore } from '@core/stores/local-settings.store';
import { SpaceStore } from '@core/stores/space.store';
import { UserStore } from '@core/stores/user.store';
import { HlmDialogService } from '@spartan-ng/helm/dialog';
import { of } from 'rxjs';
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
}) {
  TestBed.overrideComponent(FeaturesComponent, { set: { template: '<div></div>' } });
  TestBed.configureTestingModule({
    providers: [
      { provide: NotificationService, useValue: { error: overrides.notifyError } },
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: Router, useValue: { events: of(), navigate: vi.fn() } },
      { provide: ActivatedRoute, useValue: { root: { snapshot: { data: {} }, children: [] } } },
      {
        provide: SpaceStore,
        useValue: {
          selectedSpaceId: signal('space-1'),
          spaces: signal(overrides.spaces ?? []),
        },
      },
      { provide: UserStore, useValue: { isAuthenticated: signal(true) } },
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
