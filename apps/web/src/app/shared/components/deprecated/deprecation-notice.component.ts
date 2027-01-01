import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { provideIcons } from '@ng-icons/core';
import { lucideTriangleAlert } from '@ng-icons/lucide';
import { HlmIconImports } from '@spartan-ng/helm/icon';

/** Above the form of a document or block whose schema is deprecated: which one, and what to use instead. */
@Component({
  selector: 'll-deprecation-notice',
  template: `
    <ng-icon hlm size="sm" name="lucideTriangleAlert" class="mt-0.5 shrink-0" aria-hidden="true" />
    <p class="min-w-0 break-words">
      <strong class="font-medium">{{ name() }} is deprecated.</strong>
      {{ message() }}
    </p>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmIconImports],
  providers: [provideIcons({ lucideTriangleAlert })],
  host: {
    role: 'note',
    class: 'flex items-start gap-2 rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300',
  },
})
export class DeprecationNoticeComponent {
  readonly name = input.required<string>();
  readonly message = input<string>();
}
