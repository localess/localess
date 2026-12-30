import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { provideIcons } from '@ng-icons/core';
import { lucideTriangleAlert } from '@ng-icons/lucide';
import { HlmIconImports } from '@spartan-ng/helm/icon';

/**
 * What to do instead of filling a deprecated field, under its name: amber with an icon, to tell it from the field's own
 * description. With `hlmFieldDescription` on it, the field's control is described by it.
 */
@Component({
  selector: 'll-deprecation-message',
  template: `
    <ng-icon hlm size="xs" name="lucideTriangleAlert" class="mt-1 shrink-0" aria-hidden="true" />
    <span class="min-w-0 break-words">{{ message() }}</span>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmIconImports],
  providers: [provideIcons({ lucideTriangleAlert })],
  // The description after it, if there is one, stays close.
  host: { class: 'flex items-start gap-1.5 text-amber-700! dark:text-amber-400! [&+p]:-mt-3' },
})
export class DeprecationMessageComponent {
  readonly message = input.required<string>();
}
