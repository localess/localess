import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { searchMatcher } from '@core/utils/search-matcher';
import { IdName } from '@localess/shared';
import { HlmComboboxImports } from '@spartan-ng/helm/combobox';

/** A space picked by typing a part of its name; `control` holds its id. */
@Component({
  selector: 'll-space-picker',
  template: `
    <label class="sr-only" [for]="inputId()">Space</label>
    <hlm-combobox [formControl]="control()" [(search)]="search" [itemToString]="nameOf" autoHighlight>
      <hlm-combobox-input class="w-full" placeholder="Select space..." [inputId]="inputId()" />
      <hlm-combobox-content *hlmComboboxPortal>
        <hlm-combobox-empty>No space found.</hlm-combobox-empty>
        <div hlmComboboxList>
          @for (space of filtered(); track space.id) {
            <hlm-combobox-item [value]="space.id">{{ space.name }}</hlm-combobox-item>
          }
        </div>
      </hlm-combobox-content>
    </hlm-combobox>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  imports: [ReactiveFormsModule, HlmComboboxImports],
})
export class SpacePickerComponent {
  readonly control = input.required<FormControl<string | null>>();
  readonly spaces = input.required<IdName[]>();
  readonly inputId = input.required<string>();

  protected readonly search = signal('');
  protected readonly filtered = computed(() => {
    const matches = searchMatcher(this.search());
    return matches ? this.spaces().filter(it => matches(it.name)) : this.spaces();
  });

  protected readonly nameOf = (id: string): string => this.spaces().find(it => it.id === id)?.name ?? '';
}
