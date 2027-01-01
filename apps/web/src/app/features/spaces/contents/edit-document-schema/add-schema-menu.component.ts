import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { SchemaComponent } from '@localess/shared';
import { NgIcon } from '@ng-icons/core';
import { Choice, DeprecatedChoiceComponent } from '@shared/components/deprecated';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDropdownMenuImports } from '@spartan-ng/helm/dropdown-menu';
import { HlmIconImports } from '@spartan-ng/helm/icon';
import { HlmTooltipImports } from '@spartan-ng/helm/tooltip';

/**
 * An Add Schema button with its menu: the schemas a new block can have, the deprecated ones last and not to be chosen.
 * The button belongs to it on purpose: a component inside the menu is destroyed as the menu closes, and its `add` might
 * reach nobody. The items are no `<button>`: a disabled one takes no focus, so the keyboard would never get to what its
 * message says, nor close a menu that has nothing else.
 */
@Component({
  selector: 'll-add-schema-menu',
  template: `
    <!-- The reason is on the span: a disabled button shows no tooltip. -->
    <span class="inline-flex" [hlmTooltip]="full() ?? ''" [tooltipDisabled]="!full()">
      <button
        hlmBtn
        [variant]="variant()"
        size="sm"
        [hlmDropdownMenuTrigger]="menu"
        [hlmTooltip]="label()"
        [attr.aria-label]="label()"
        [attr.aria-description]="full()"
        [disabled]="disabled() || !!full()">
        <ng-icon hlm size="sm" [name]="icon()" />
      </button>
    </span>
    <ng-template #menu>
      <hlm-dropdown-menu class="w-60">
        @for (choice of choices(); track choice.item.id) {
          @let schema = choice.item;
          @if (choice.separated) {
            <hlm-dropdown-menu-separator />
          }
          <div
            hlmDropdownMenuItem
            class="data-disabled:opacity-100"
            [disabled]="choice.disabled"
            (triggered)="add.emit(schema)"
            [hlmTooltip]="schema.description || ''">
            @if (schema.deprecated) {
              <ll-deprecated-choice
                [name]="schema.displayName || schema.name"
                [message]="schema.deprecatedDescription"
                [disabled]="choice.disabled" />
            } @else {
              {{ schema.displayName || schema.name }}
            }
          </div>
        }
      </hlm-dropdown-menu>
    </ng-template>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DeprecatedChoiceComponent, HlmButtonImports, HlmDropdownMenuImports, HlmIconImports, HlmTooltipImports, NgIcon],
  host: { class: 'contents' },
})
export class AddSchemaMenuComponent {
  readonly label = input.required<string>();
  readonly icon = input.required<string>();
  readonly choices = input.required<Choice<SchemaComponent>[]>();
  readonly variant = input<'ghost' | 'outline'>('ghost');
  readonly disabled = input(false);
  /** Why no block can be added (`fullReason`): disables the button, and is its tooltip. */
  readonly full = input<string>();
  readonly add = output<SchemaComponent>();
}
