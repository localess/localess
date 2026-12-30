import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { PlaceholderDifference } from '@localess/shared';

/** How a translation's placeholders differ from the original's ("{name} is missing."): in the editor, after Translate Locale and in Import. */
@Component({
  selector: 'll-placeholder-difference',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block wrap-anywhere text-amber-700 dark:text-amber-400' },
  template: `
    @for (name of difference().missing; track name) {
      <span class="mr-2"
        ><code>{{ name }}</code> is missing.</span
      >
    }
    @for (name of difference().unknown; track name) {
      <span class="mr-2"
        ><code>{{ name }}</code> is not in the original.</span
      >
    }
  `,
})
export class PlaceholderDifferenceComponent {
  readonly difference = input.required<PlaceholderDifference>();
}
