import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { Release } from '@shared/generated/github/models/release';
import { ReposService } from '@shared/generated/github/services/repos.service';
import { NotificationService } from '@core/services/notification.service';
import { LocalSettingsStore } from '@core/stores/local-settings.store';
import { SpaceStore } from '@core/stores/space.store';
import { UserStore } from '@core/stores/user.store';
import { HlmDialogService } from '@spartan-ng/helm/dialog';
import { EMPTY, of } from 'rxjs';
import { vi } from 'vitest';

import { environment } from '../../environments/environment';
import { FeaturesComponent } from './features.component';
import { WHATS_NEW } from './whats-new/whats-new.data';
import { WhatsNewDialogComponent } from './whats-new/whats-new-dialog.component';

/** A release one minor ahead of this build, derived so a version bump can't make it "current". */
const NEWER_VERSION = (([major, minor]) => `${major}.${minor + 1}.0`)(environment.version.split('.').map(Number));

function configureModule(overrides: {
  notifyError: ReturnType<typeof vi.fn>;
  /** What the user has already read in the What's New dialog; defaults to nothing seen yet. */
  lastSeenWhatsNewVersion?: string;
  /** Latest GitHub release; omit to simulate GitHub never answering. */
  latestRelease?: Partial<Release> | null;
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
      {
        provide: ReposService,
        useValue: {
          reposGetLatestRelease: vi
            .fn()
            .mockReturnValue(overrides.latestRelease === null ? EMPTY : of((overrides.latestRelease ?? {}) as Release)),
        },
      },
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

  /** The row always states the running version, so a silent GitHub must not read as "up to date... or gone". */
  it('reports no new version when GitHub never answers', () => {
    const fixture = configureModule({ ...whatsNewDefaults, latestRelease: null });
    fixture.detectChanges();

    expect(fixture.componentInstance.latestRelease()).toBeUndefined();
    expect(fixture.componentInstance.hasNewVersion()).toBe(false);
  });

  it('reports no new version when GitHub answers without a tag', () => {
    const fixture = configureModule({ ...whatsNewDefaults, latestRelease: {} });
    fixture.detectChanges();

    expect(fixture.componentInstance.hasNewVersion()).toBe(false);
  });

  it('reports a new version when the GitHub tag is ahead of this build', () => {
    const fixture = configureModule({
      ...whatsNewDefaults,
      latestRelease: { tag_name: NEWER_VERSION, html_url: `https://github.com/localess/localess/releases/tag/${NEWER_VERSION}` },
    });
    fixture.detectChanges();

    expect(fixture.componentInstance.hasNewVersion()).toBe(true);
  });

  it('reports no new version when the GitHub tag matches this build', () => {
    const fixture = configureModule({ ...whatsNewDefaults, latestRelease: { tag_name: environment.version } });
    fixture.detectChanges();

    expect(fixture.componentInstance.hasNewVersion()).toBe(false);
  });

  /** The state the repository is actually in: the newest published release is still a 3.x one. */
  it('ignores a release from before the supported floor', () => {
    const fixture = configureModule({ ...whatsNewDefaults, latestRelease: { tag_name: 'v3.2.0' } });
    fixture.detectChanges();

    expect(fixture.componentInstance.latestRelease()).toBeUndefined();
    expect(fixture.componentInstance.hasNewVersion()).toBe(false);
    expect(fixture.componentInstance.versionTooltip()).toBe('You are on the latest version.');
  });

  /** The floor is inclusive: 4.0.0 itself is supported, it is simply not newer than this build. */
  it('keeps the release at the supported floor', () => {
    const fixture = configureModule({ ...whatsNewDefaults, latestRelease: { tag_name: '4.0.0' } });
    fixture.detectChanges();

    expect(fixture.componentInstance.latestRelease()).toBeDefined();
    expect(fixture.componentInstance.hasNewVersion()).toBe(false);
  });

  /** Releases are tagged `v5.1.0`. `Version: 5.0.0` above `v5.1.0 available` would read as two schemes. */
  it('announces the available version without the v of its tag', () => {
    const fixture = configureModule({ ...whatsNewDefaults, latestRelease: { tag_name: `v${NEWER_VERSION}` } });
    fixture.detectChanges();

    expect(fixture.componentInstance.hasNewVersion()).toBe(true);
    expect(fixture.componentInstance.versionTooltip()).toContain(`Version ${NEWER_VERSION} is available.`);
  });

  it('counts whole days between the build and the newer release', () => {
    const fixture = configureModule({
      ...whatsNewDefaults,
      buildDate: '2026-06-01T00:00:00.000Z',
      latestRelease: { tag_name: NEWER_VERSION, published_at: '2026-07-18T00:00:00.000Z' },
    });
    fixture.detectChanges();

    expect(fixture.componentInstance.daysBehind()).toBe(47);
    expect(fixture.componentInstance.versionTooltip()).toContain('released 47 days after your build');
  });

  it('says day rather than days for a single day', () => {
    const fixture = configureModule({
      ...whatsNewDefaults,
      buildDate: '2026-06-01T00:00:00.000Z',
      latestRelease: { tag_name: NEWER_VERSION, published_at: '2026-06-02T00:00:00.000Z' },
    });
    fixture.detectChanges();

    expect(fixture.componentInstance.daysBehind()).toBe(1);
    expect(fixture.componentInstance.versionTooltip()).toContain('released 1 day after your build');
  });

  /** A build made after the release still shows the update, just without a day count. */
  it('reports no gap when the build is newer than the release', () => {
    const fixture = configureModule({
      ...whatsNewDefaults,
      buildDate: '2026-08-01T00:00:00.000Z',
      latestRelease: { tag_name: NEWER_VERSION, published_at: '2026-07-18T00:00:00.000Z' },
    });
    fixture.detectChanges();

    expect(fixture.componentInstance.hasNewVersion()).toBe(true);
    expect(fixture.componentInstance.daysBehind()).toBe(0);
  });

  it('reports no gap in a development build, which has no date', () => {
    const fixture = configureModule({
      ...whatsNewDefaults,
      latestRelease: { tag_name: NEWER_VERSION, published_at: '2026-07-18T00:00:00.000Z' },
    });
    fixture.detectChanges();

    expect(fixture.componentInstance.daysBehind()).toBe(0);
  });

  /** The floor leaves 4.0.0 as the only release that survives without being newer than the build. */
  it('reports no gap when already on the latest version', () => {
    const fixture = configureModule({
      ...whatsNewDefaults,
      buildDate: '2026-06-01T00:00:00.000Z',
      latestRelease: { tag_name: environment.version, published_at: '2026-01-01T00:00:00.000Z' },
    });
    fixture.detectChanges();

    expect(fixture.componentInstance.daysBehind()).toBe(0);
    expect(fixture.componentInstance.versionTooltip()).toContain('You are on the latest version.');
  });

  /** An unparsable published_at must not surface as NaN in the sidebar. */
  it('reports no gap when a date cannot be parsed', () => {
    const fixture = configureModule({
      ...whatsNewDefaults,
      buildDate: '2026-06-01T00:00:00.000Z',
      latestRelease: { tag_name: NEWER_VERSION, published_at: 'not-a-date' },
    });
    fixture.detectChanges();

    expect(fixture.componentInstance.daysBehind()).toBe(0);
  });

  /** How old the install is only matters next to an upgrade prompt, so that is where the date rides. */
  it('names the build date in the tooltip when an update is available', () => {
    const fixture = configureModule({
      ...whatsNewDefaults,
      buildDate: '2026-06-01T00:00:00.000Z',
      latestRelease: { tag_name: NEWER_VERSION, published_at: '2026-07-18T00:00:00.000Z' },
    });
    fixture.detectChanges();

    expect(fixture.componentInstance.versionTooltip()).toContain('This build is from');
  });

  it('names a test image and its commit, with nothing newer out', () => {
    const buildVersion = `${environment.version}-dev.20261217160258`;
    const fixture = configureModule({ ...whatsNewDefaults, buildDate: '2026-12-17T16:02:58.000Z', buildVersion });
    fixture.detectChanges();

    expect(fixture.componentInstance.versionLabel()).toBe(`${environment.version} (dev)`);
    expect(fixture.componentInstance.hasNewVersion()).toBe(false);
    expect(fixture.componentInstance.versionTooltip()).toBe(`Pre-release ${buildVersion}, not for production. Commit test.`);
  });

  it('offers a test image the release it led to', () => {
    const fixture = configureModule({
      ...whatsNewDefaults,
      buildDate: '2026-12-17T16:02:58.000Z',
      buildVersion: `${environment.version}-dev.20261217160258`,
      latestRelease: { tag_name: `v${environment.version}`, published_at: '2026-12-20T16:02:58.000Z' },
    });
    fixture.detectChanges();

    expect(fixture.componentInstance.hasNewVersion()).toBe(true);
    expect(fixture.componentInstance.daysBehind()).toBe(3);
  });

  /** `BUILD_VERSION` may be any text in a self-built image. */
  it('ignores a build that names another release', () => {
    const fixture = configureModule({ ...whatsNewDefaults, buildDate: '2026-06-01T00:00:00.000Z', buildVersion: '4.0.0' });
    fixture.detectChanges();

    expect(fixture.componentInstance.versionLabel()).toBe(environment.version);
  });

  /** Nothing to act on when current, so the tooltip stays a single sentence. */
  it('keeps the up-to-date tooltip free of build details', () => {
    const fixture = configureModule({ ...whatsNewDefaults, buildDate: '2026-06-01T00:00:00.000Z' });
    fixture.detectChanges();

    expect(fixture.componentInstance.versionTooltip()).toBe('You are on the latest version.');
  });
});
