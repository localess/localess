import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, effect, inject } from '@angular/core';
import { NavigationEnd, NavigationError, Router, RouterModule } from '@angular/router';
import { UserStore } from '@core/stores/user.store';
import { HlmToasterImports } from '@spartan-ng/helm/sonner';
import { filter, take } from 'rxjs';

/** Shown on the loading screen while the session check is retried. */
export const SERVER_UNAVAILABLE_MESSAGE = 'The server is unavailable. Retrying…';

@Component({
  selector: 'll-root',
  templateUrl: './app.component.html',
  styleUrls: ['./app.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterModule, HlmToasterImports],
})
export class AppComponent {
  private readonly document = inject(DOCUMENT);
  private readonly userStore = inject(UserStore);

  constructor() {
    // The loading screen in index.html (#ll-boot) stays until the first page is shown (its guards ran: the user is
    // known), then fades out.
    inject(Router)
      .events.pipe(
        filter(event => event instanceof NavigationEnd || event instanceof NavigationError),
        take(1),
      )
      .subscribe(() => this.hideLoadingScreen());
    // The first page waits for the session check (the guards); while the server is restarting or out of reach, it is
    // retried and the loading screen says so. A toast would be hidden behind the screen.
    effect(() => this.showLoadingMessage(this.userStore.unreachable() ? SERVER_UNAVAILABLE_MESSAGE : undefined));
  }

  private showLoadingMessage(message: string | undefined): void {
    const element = this.document.querySelector<HTMLElement>('#ll-boot .message');
    if (!element) return;
    element.textContent = message ?? '';
    element.hidden = !message;
  }

  private hideLoadingScreen(): void {
    const screen = this.document.getElementById('ll-boot');
    if (!screen) return;
    // Out of the accessibility tree at once: while it fades it is no longer a status (and a page's own role="status",
    // shown in the same moment, stays the only one).
    screen.setAttribute('aria-hidden', 'true');
    screen.classList.add('ll-boot-done');
    setTimeout(() => screen.remove(), 300);
  }
}
