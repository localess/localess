import { DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslateLocaleService } from '@core/services/translate-locale.service';
import { provideIcons } from '@ng-icons/core';
import { lucideCircleAlert, lucideTriangleAlert } from '@ng-icons/lucide';
import { PlaceholderDifferenceComponent } from '@shared/components/placeholder-difference';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmIconImports } from '@spartan-ng/helm/icon';
import { HlmPopoverImports } from '@spartan-ng/helm/popover';
import { HlmProgressImports } from '@spartan-ng/helm/progress';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';

/**
 * The Translate Locale this tab runs (`TranslateLocaleService`), in the app header: it goes on whatever page the user
 * opens. A pill with how far it got, and a popover with Cancel; afterwards the keys that could not be translated and the
 * texts whose placeholders changed, each a link to its key, until they are dismissed.
 */
@Component({
  selector: 'll-translate-locale-progress',
  templateUrl: './translate-locale-progress.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DecimalPipe,
    NgTemplateOutlet,
    RouterLink,
    PlaceholderDifferenceComponent,
    HlmBadgeImports,
    HlmButtonImports,
    HlmIconImports,
    HlmPopoverImports,
    HlmProgressImports,
    HlmSpinnerImports,
  ],
  providers: [provideIcons({ lucideCircleAlert, lucideTriangleAlert })],
})
export class TranslateLocaleProgressComponent {
  protected readonly service = inject(TranslateLocaleService);
}
