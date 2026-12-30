import { ChangeDetectionStrategy, Component } from '@angular/core';
import { DEPRECATED_BADGE } from '@shared/models/schema.model';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';

/** The badge beside a deprecated field's name, inside its label: a screen reader says it with the name. */
@Component({
  selector: 'll-deprecated-badge',
  template: `<span hlmBadge variant="outline" [class]="badge">Deprecated</span>`,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmBadgeImports],
  host: { class: 'inline-flex' },
})
export class DeprecatedBadgeComponent {
  protected readonly badge = DEPRECATED_BADGE;
}
