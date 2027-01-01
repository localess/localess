import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { EntryLimits } from '@localess/shared';

/** Whether a list field holds the most entries it takes: nothing can be added. */
export const isFull = (count: number, { max }: EntryLimits): boolean => max !== undefined && count >= max;

/** How many more entries the field takes; `undefined`: as many as you like. */
export const roomFor = (count: number, { max }: EntryLimits): number | undefined =>
  max === undefined ? undefined : Math.max(0, max - count);

/** Why Add and Clone are disabled; `undefined` while there is room. */
export const fullReason = (count: number, limits: EntryLimits): string | undefined =>
  isFull(count, limits) ? `The field takes at most ${limits.max}. Remove one to add another.` : undefined;

/**
 * How much of a list field's limits is used, next to its name: "3 of 5", and "at least 2" while it holds fewer. An
 * optional field may stay empty: its minimum shows once there is an entry. Nothing for a field without limits, nor once
 * a minimum without a maximum is met.
 */
@Component({
  selector: 'll-entry-count',
  template: `<span>{{ text() }}</span>
    @if (full(); as reason) {
      <span class="sr-only">{{ reason }}</span>
    }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'text-muted-foreground text-sm font-normal', '[class.hidden]': '!text()' },
})
export class EntryCountComponent {
  readonly count = input.required<number>();
  readonly limits = input.required<EntryLimits>();
  /** Whether the field must have a value here: its minimum then shows while it is empty too. */
  readonly required = input(false);
  /**
   * Why nothing can be added (`fullReason`), for screen readers: the disabled buttons say it in a tooltip, and no key
   * reaches them.
   */
  readonly full = input<string>();

  protected readonly text = computed(() => {
    const { min, max } = this.limits();
    const count = this.count();
    const used = max === undefined ? undefined : `${count} of ${max}`;
    const missing = min !== undefined && count < min && (count > 0 || this.required()) ? `at least ${min}` : undefined;
    return [used, missing].filter(Boolean).join(', ');
  });
}
