import { ChangeDetectionStrategy, Component, input } from '@angular/core';

import { DeprecatedBadgeComponent } from './deprecated-badge.component';

/**
 * A deprecated entry of a list to choose from (`toChoices`): its name with the badge, and under it what to use instead,
 * always visible. Goes inside the list's item, which gets the class `data-disabled:opacity-100`: the message has to stay
 * readable, so the name is muted here instead. `&ngsp;`: a screen reader says the parts as separate words.
 */
@Component({
  selector: 'll-deprecated-choice',
  template: `
    <span class="flex items-center justify-between gap-2">
      <span class="min-w-0 break-words" [class.text-muted-foreground]="disabled()">{{ name() }}</span
      >&ngsp;<ll-deprecated-badge class="shrink-0" />
    </span>
    @if (message(); as text) {
      &ngsp;<span class="text-xs break-words text-amber-700! dark:text-amber-400!">{{ text }}</span>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DeprecatedBadgeComponent],
  host: { class: 'flex min-w-0 flex-1 flex-col gap-0.5 text-start' },
})
export class DeprecatedChoiceComponent {
  readonly name = input.required<string>();
  readonly message = input<string>();
  readonly disabled = input(false);
}
