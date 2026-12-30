import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { FormGroup, ReactiveFormsModule } from '@angular/forms';
import { FormErrorHandlerService } from '@core/error-handler/form-error-handler.service';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmSwitchImports } from '@spartan-ng/helm/switch';
import { HlmTextareaImports } from '@spartan-ng/helm/textarea';

/** The box that deprecates a schema, a field or an enum's value: the `deprecated` and `deprecatedDescription` of `form`. */
@Component({
  selector: 'll-schema-edit-deprecation',
  templateUrl: './edit-deprecation.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, HlmFieldImports, HlmSwitchImports, HlmTextareaImports],
  host: { class: 'flex flex-col gap-4 rounded-lg border p-3' },
})
export class EditDeprecationComponent {
  protected readonly fe = inject(FormErrorHandlerService);

  readonly form = input.required<FormGroup>();
  /** What deprecating it means. */
  readonly meaning = input.required<string>();
  readonly messageLabel = input('Message for editors');
  /** Before the ids of its controls: a schema's box and the one of its open field or value are on one page. */
  readonly idPrefix = input('');
}
