import {
  CDK_TABLE,
  CdkTable,
  DataRowOutlet,
  FooterRowOutlet,
  HeaderRowOutlet,
  NoDataRowOutlet,
  STICKY_POSITIONING_LISTENER,
} from '@angular/cdk/table';
import { ChangeDetectionStrategy, Component, OnInit, ViewEncapsulation } from '@angular/core';
import { HlmTable, HlmTBody, HlmTFoot, HlmTHead } from '@spartan-ng/helm/table';

/**
 * The ll-table component. Mirrors MatTable, extending CdkTable directly and
 * authoring its own <thead>/<tbody>/<tfoot> so hlmTHead/hlmTBody/hlmTFoot can
 * be applied (impossible when using a bare `<table cdk-table>`, whose own
 * internal template generates those sections opaquely).
 */
@Component({
  selector: 'll-table, table[ll-table]',
  exportAs: 'llTable',
  template: `
    <ng-content select="caption" />
    <ng-content select="colgroup, col" />
    <thead hlmTHead role="rowgroup">
      <ng-container headerRowOutlet></ng-container>
    </thead>
    <tbody hlmTBody role="rowgroup">
      <ng-container rowOutlet></ng-container>
      <ng-container noDataRowOutlet></ng-container>
    </tbody>
    <tfoot hlmTFoot role="rowgroup">
      <ng-container footerRowOutlet></ng-container>
    </tfoot>
  `,
  hostDirectives: [HlmTable],
  providers: [
    { provide: CdkTable, useExisting: LlTable },
    { provide: CDK_TABLE, useExisting: LlTable },
    { provide: STICKY_POSITIONING_LISTENER, useValue: null },
  ],
  encapsulation: ViewEncapsulation.None,
  // CDK's own note (see CdkTable / MatTable source): the table needs Angular's
  // default change-detection timing to reliably catch structural changes —
  // OnPush is deliberately NOT used here, unlike every other component in this app.
  // eslint-disable-next-line @angular-eslint/prefer-on-push-component-change-detection -- deliberate, see above
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [HeaderRowOutlet, DataRowOutlet, NoDataRowOutlet, FooterRowOutlet, HlmTHead, HlmTBody, HlmTFoot],
})
export class LlTable<T> extends CdkTable<T> implements OnInit {
  /**
   * A list that updates live is read again on every change, each row a new object. Tracked by its id, a row stays the
   * same row: its open menu stays open and keeps the focus. Not with `multiTemplateDataRows`: the rows of one entry
   * share its id.
   */
  override ngOnInit(): void {
    super.ngOnInit();
    if (!this.trackBy && !this.multiTemplateDataRows) this.trackBy = trackById;
  }

  /**
   * CDK gives a row it keeps its new data and leaves drawing it to the page's next check. An OnPush page that reads
   * nothing of the rows itself is not checked, and the row would go on showing the old data.
   */
  override renderRows(): void {
    super.renderRows();
    this._changeDetectorRef.markForCheck();
  }
}

/** The row's id; the row itself when it has none. */
function trackById(_index: number, row: unknown): unknown {
  return (row as { id?: unknown } | null)?.id ?? row;
}
