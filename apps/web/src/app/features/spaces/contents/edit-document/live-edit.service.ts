import { DestroyRef, inject, Injectable } from '@angular/core';
import { ContentService } from '@core/services/content.service';
import { ContentRefs, contentRefs, ContentResolved } from '@localess/shared';
import { Subscription, timeout } from 'rxjs';

import { LiveEditEvent } from './edit-document.model';

/** An edit waits this long for what it points to, then goes without it. */
const RESOLVE_TIMEOUT = 3000;

interface LiveEdit {
  spaceId: string;
  /** The locale `event.data` was extracted for: references are read in it. */
  locale: string;
  event: LiveEditEvent;
  /** Hands the event to the preview. */
  send: (event: LiveEditEvent) => void;
}

const nothingAsked = (): Record<keyof ContentRefs, Set<string>> => ({ assets: new Set(), links: new Set(), references: new Set() });
const nothingResolved = (): ContentResolved => ({ assets: {}, links: {}, references: {} });

function pick<T>(from: Record<string, T>, ids: string[]): Record<string, T> {
  return Object.fromEntries(ids.filter(id => Object.hasOwn(from, id)).map(id => [id, from[id]]));
}

/**
 * Sends each edit to the preview with the links, references and assets its data points to: the page fetched its own when
 * it loaded, so it has none for what was picked since. Only ids not asked for yet are read, so typing sends no request.
 * While one is read the edit is held (the latest one, when more follow), so the page never shows it unresolved.
 *
 * One per open document: provided by `EditDocumentComponent`.
 */
@Injectable()
export class LiveEditService {
  private readonly contentService = inject(ContentService);

  private asked = nothingAsked();
  private resolved = nothingResolved();
  private locale: string | undefined;
  private held: LiveEdit | undefined;
  private request: Subscription | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.request?.unsubscribe());
  }

  send(edit: LiveEdit): void {
    // A structure change held back stays one when text is typed after it.
    const type = this.held?.event.type === 'change' ? 'change' : edit.event.type;
    this.held = { ...edit, event: { ...edit.event, type } };
    if (edit.locale !== this.locale) this.forget();
    else if (!this.request) this.flush();
  }

  /** Reads everything again from the next edit on: after a save, and for a page that just loaded. An edit held still goes. */
  forget(): void {
    this.request?.unsubscribe();
    this.request = undefined;
    this.asked = nothingAsked();
    this.resolved = nothingResolved();
    this.locale = this.held?.locale;
    this.flush();
  }

  private flush(): void {
    const edit = this.held;
    if (!edit) return;
    const refs = contentRefs(edit.event.data);
    const missing: ContentRefs = {
      assets: refs.assets.filter(id => !this.asked.assets.has(id)),
      links: refs.links.filter(id => !this.asked.links.has(id)),
      references: refs.references.filter(id => !this.asked.references.has(id)),
    };
    if (!missing.assets.length && !missing.links.length && !missing.references.length) {
      this.release({
        links: pick(this.resolved.links, refs.links),
        references: pick(this.resolved.references, refs.references),
        assets: pick(this.resolved.assets, refs.assets),
      });
      return;
    }
    this.request = this.contentService
      .resolve(edit.spaceId, { locale: edit.locale, ...missing })
      .pipe(timeout(RESOLVE_TIMEOUT))
      .subscribe({
        next: found => {
          this.request = undefined;
          for (const kind of ['assets', 'links', 'references'] as const) {
            missing[kind].forEach(id => this.asked[kind].add(id));
            Object.assign(this.resolved[kind], found[kind]);
          }
          // Again: the edit held now may be a later one, pointing to more.
          this.flush();
        },
        error: () => {
          this.request = undefined;
          this.release();
        },
      });
  }

  private release(resolved?: ContentResolved): void {
    const edit = this.held;
    this.held = undefined;
    edit?.send({ ...edit.event, ...resolved });
  }
}
