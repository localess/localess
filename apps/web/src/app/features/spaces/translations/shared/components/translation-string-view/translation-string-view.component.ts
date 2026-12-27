import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { SafeHtmlPipe } from '@shared/pipes/safe-html.pipe';

import { highlightPlaceholders } from '../../highlight-placeholders';

@Component({
  selector: 'll-translation-string-view',
  standalone: true,
  templateUrl: './translation-string-view.component.html',
  styleUrls: ['./translation-string-view.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SafeHtmlPipe],
})
export class TranslationStringViewComponent {
  value = input.required<string>();
  enableHighlighting = input<boolean>(false);
  readonly highlightedText = computed(() => highlightPlaceholders(this.value()));
}
