import { HttpHeaders } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

vi.mock('@spartan-ng/brain/sonner', () => ({ toast: { info: vi.fn() } }));

import { toast } from '@spartan-ng/brain/sonner';

import { environment } from '../../../environments/environment';
import { AppUpdateService, BUILD_TIME_HEADER, UI_BUILD_TIME, VERSION_HEADER } from './app-update.service';

describe('AppUpdateService', () => {
  const at = (hour: number) => `2026-12-28T${hour}:00:00.000Z`;
  const answer = (time?: string, version = '99.1.0') =>
    new HttpHeaders({ [VERSION_HEADER]: version, ...(time ? { [BUILD_TIME_HEADER]: time } : {}) });

  function setup(built: string | undefined = at(10)) {
    TestBed.configureTestingModule({ providers: [{ provide: UI_BUILD_TIME, useFactory: () => built }] });
    return TestBed.inject(AppUpdateService);
  }

  const asked = () => vi.mocked(toast.info).mock.calls.map(([message]) => message);

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('asks once the server is a newer build, naming its release, and stays until the user decides', () => {
    const service = setup();
    service.check(answer(at(10)));
    expect(asked()).toEqual([]);
    service.check(answer(at(11)));
    expect(asked()).toEqual(['Localess was updated to 99.1.0']);
    expect(vi.mocked(toast.info).mock.calls[0][1]).toMatchObject({ duration: Infinity, cancel: { label: 'Later' } });
  });

  it('asks about each update once: "Later" holds until the next one', () => {
    const service = setup();
    for (const hour of [11, 11, 12, 11, 12]) service.check(answer(at(hour)));
    expect(asked()).toHaveLength(2);
  });

  it('ignores an older build: a cached answer, or an instance about to be replaced', () => {
    setup().check(answer('2026-12-01T10:00:00.000Z'));
    expect(asked()).toEqual([]);
  });

  it('names no version when only the build is another one', () => {
    setup().check(answer(at(11), environment.version));
    expect(asked()).toEqual(['Localess was updated']);
  });

  it('has nothing to compare when the server does not name a time, or this is a development build', () => {
    setup().check(answer());
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: UI_BUILD_TIME, useValue: undefined }] });
    TestBed.inject(AppUpdateService).check(answer(at(11)));
    expect(asked()).toEqual([]);
  });

  it('reloads on "Reload", and stays in case the user keeps the page because of unsaved work', () => {
    const reload = vi.fn();
    const service = setup();
    vi.spyOn(document, 'defaultView', 'get').mockReturnValue({ location: { reload } } as never);
    service.ask();
    const { action } = vi.mocked(toast.info).mock.calls[0][1] as { action: { onClick: (event: MouseEvent) => void } };
    const click = new MouseEvent('click', { cancelable: true });
    action.onClick(click);
    vi.restoreAllMocks();
    expect(reload).toHaveBeenCalledOnce();
    expect(click.defaultPrevented).toBe(true);
  });
});
