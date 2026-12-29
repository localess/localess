import { DOCUMENT } from '@angular/common';
import { DestroyRef, effect, inject, Injectable, Injector } from '@angular/core';
import { TabPresenceService } from '@core/api/tab-presence.service';
import { TranslateLocaleService } from '@core/services/translate-locale.service';
import { DocumentTitleService } from '@core/title/document-title.service';

/** How long each of the two icons shows while this tab works: the Swap of the sidebar logo, in the browser tab. */
export const TAB_ICON_FRAME_MS = 700;
/** The tab icon with the L's colours swapped (generated with the rest of the logo set). */
export const TAB_ICON_SWAPPED = 'assets/favicon-swapped-32x32.png';

/**
 * While Translate Locale runs in this tab, shows it in the browser tab, so it can be seen from another one: the tab
 * icon swaps its colours, and the title leads with the progress ("42% Translate Locale · Localess - Contents"). Both go
 * back to normal when it ends. Meanwhile the tab stays connected, hidden or not (`TabPresenceService`). Started once by
 * the features shell.
 */
@Injectable({ providedIn: 'root' })
export class TabActivityService {
  private readonly document = inject(DOCUMENT);
  private readonly presence = inject(TabPresenceService);
  private readonly translateLocale = inject(TranslateLocaleService);
  private readonly documentTitle = inject(DocumentTitleService);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);

  private started = false;
  private timer?: ReturnType<typeof setInterval>;
  /** Each icon link with the icon it had before the swapping began. */
  private icons: { link: HTMLLinkElement; href: string }[] = [];

  start(): void {
    if (this.started) return;
    this.started = true;
    effect(
      () => {
        const running = this.translateLocale.running();
        const percent = this.translateLocale.percent();
        this.presence.setBusy(running);
        // "Translate Locale…" until the first step ended.
        this.documentTitle.setActivity(
          running ? (percent === undefined ? 'Translate Locale…' : `${percent}% Translate Locale`) : undefined,
        );
        if (running) this.swapIcon();
        else this.restoreIcon();
      },
      { injector: this.injector },
    );
    this.destroyRef.onDestroy(() => {
      this.restoreIcon();
      this.documentTitle.setActivity(undefined);
    });
  }

  private swapIcon(): void {
    if (this.timer || this.reducedMotion()) return;
    // rel="icon" only: not the apple-touch-icon, which a browser tab never shows.
    this.icons = [...this.document.querySelectorAll<HTMLLinkElement>('link[rel]')]
      .filter(link => link.rel.split(/\s+/).includes('icon'))
      .map(link => ({ link, href: link.href }));
    let swapped = false;
    this.timer = setInterval(() => {
      swapped = !swapped;
      for (const { link, href } of this.icons) link.href = swapped ? TAB_ICON_SWAPPED : href;
    }, TAB_ICON_FRAME_MS);
  }

  private restoreIcon(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = undefined;
    for (const { link, href } of this.icons) link.href = href;
    this.icons = [];
  }

  private reducedMotion(): boolean {
    return this.document.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  }
}
