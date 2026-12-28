import { DOCUMENT } from '@angular/common';
import { HttpHeaders } from '@angular/common/http';
import { inject, Injectable, InjectionToken } from '@angular/core';
import { toast } from '@spartan-ng/brain/sonner';

import { buildInfo } from '../../../environments/build-info';
import { environment } from '../../../environments/environment';

/** On every answer of the server (its `response-headers.ts`): the release that runs, and when it was built. */
export const VERSION_HEADER = 'X-Localess-Version';
export const BUILD_TIME_HEADER = 'X-Localess-Build-Time';

/** When the UI in this tab was built. Undefined in a development build: nothing to compare. */
export const UI_BUILD_TIME = new InjectionToken<string | undefined>('UI_BUILD_TIME', { factory: () => buildInfo?.time });

const TOAST_ID = 'app-update';

/**
 * Asks the user to reload once the server is a newer build than the UI in this tab. An older one is ignored: an answer
 * from a cache, or from an instance about to be replaced. Never reloads by itself: the user may have unsaved work.
 */
@Injectable({ providedIn: 'root' })
export class AppUpdateService {
  private readonly document = inject(DOCUMENT);
  /** This tab's build, then the newest one the user was asked about: "Later" holds until the next update. */
  private known = Date.parse(inject(UI_BUILD_TIME) ?? '');

  /** Looks at an answer of the server. */
  check(headers: HttpHeaders): void {
    const built = Date.parse(headers.get(BUILD_TIME_HEADER) ?? '');
    // Also false when either is unknown (NaN).
    if (!(built > this.known)) return;
    this.known = built;
    this.ask(headers.get(VERSION_HEADER) ?? undefined);
  }

  /** Stays until the user decides, and also when they chose to keep the page because of unsaved changes. */
  ask(version?: string): void {
    // Another build of the same release (a test image) has no number to tell them.
    const release = version && version !== environment.version ? ` to ${version}` : '';
    toast.info(`Localess was updated${release}`, {
      id: TOAST_ID,
      position: 'bottom-left',
      description: 'Save your work, then reload the page.',
      duration: Number.POSITIVE_INFINITY,
      action: {
        label: 'Reload',
        onClick: event => {
          event.preventDefault();
          this.document.defaultView?.location.reload();
        },
      },
      cancel: { label: 'Later' },
    });
  }
}
