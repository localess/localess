import { Directive, input, output } from '@angular/core';

@Directive({
  selector: '[llFileDragDrop]',
  host: {
    '[class.file-drag-and-drop-wrapper]': 'classEnabled',
    '(dragover)': 'onDragOver($event)',
    '(dragleave)': 'onDragLeave($event)',
    '(drop)': 'onDrop($event)',
  },
})
export class FileDragAndDropDirective {
  /** Takes no file: the pointer says so, and the browser doesn't open a file dropped here either. */
  readonly disabled = input(false, { alias: 'llFileDragDropDisabled' });
  filesChanges = output<File[]>();
  protected classEnabled = false;

  onDragOver(event: DragEvent) {
    event.preventDefault();
    event.stopPropagation();
    if (this.disabled()) {
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'none';
      return;
    }
    this.classEnabled = true;
  }

  onDragLeave(event: DragEvent) {
    event.preventDefault();
    event.stopPropagation();
    this.classEnabled = false;
  }

  onDrop(event: DragEvent) {
    event.preventDefault();
    event.stopPropagation();
    this.classEnabled = false;
    if (this.disabled()) return;

    const files = event.dataTransfer?.files;
    this.filesChanges.emit(Array.from(files || []));
  }
}
