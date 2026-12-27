import { ChangeDetectionStrategy, Component, computed, ElementRef, input, model, viewChild } from '@angular/core';
import { TRANSLATION_VALUE_MAX_LENGTH } from '@localess/shared';
import { SafeHtmlPipe } from '@shared/pipes/safe-html.pipe';
import { HlmInputGroupImports } from '@spartan-ng/helm/input-group';

import { highlightPlaceholders } from '../../highlight-placeholders';

@Component({
  selector: 'll-translation-string-edit',
  standalone: true,
  templateUrl: './translation-string-edit.component.html',
  styleUrls: ['./translation-string-edit.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmInputGroupImports, SafeHtmlPipe],
})
export class TranslationStringEditComponent {
  readonly maxLength = TRANSLATION_VALUE_MAX_LENGTH;
  value = model.required<string>();
  enableHighlighting = input<boolean>(false);

  readonly $backdrop = viewChild.required<ElementRef<HTMLDivElement>>('backdrop');
  readonly $textarea = viewChild.required<ElementRef<HTMLTextAreaElement>>('textarea');
  readonly highlightedText = computed(() => highlightPlaceholders(this.value()));

  protected handleScroll(): void {
    const textarea = this.$textarea().nativeElement;
    const backdrop = this.$backdrop().nativeElement;

    backdrop.scrollTop = textarea.scrollTop;
    backdrop.scrollLeft = textarea.scrollLeft;
  }
}
