import { ChangeDetectionStrategy, Component, inject, Injector, signal, TrackByFunction } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { LlTableImports } from './table.imports';
import { TableDataSource } from './table-data-source';

interface Row {
  id?: string;
  name: string;
}

// OnPush, and its template reads nothing of the rows itself: only the table can tell it that a row changed.
@Component({
  template: `
    <table ll-table [dataSource]="dataSource" [trackBy]="trackBy">
      <ng-container llColumnDef="name">
        <th llHeaderCell *llHeaderCellDef>Name</th>
        <td llCell *llCellDef="let element">{{ element.name }}</td>
      </ng-container>
      <tr ll-header-row *llHeaderRowDef="['name']"></tr>
      <tr ll-row *llRowDef="let row; columns: ['name']" class="data" (click)="clicked = row"></tr>
    </table>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [LlTableImports],
})
class ListComponent {
  readonly rows = signal<Row[]>([]);
  readonly dataSource = new TableDataSource<Row>(this.rows, inject(Injector));
  trackBy!: TrackByFunction<Row>;
  clicked?: Row;
}

// Two table rows for each entry, as the webhook log has.
@Component({
  template: `
    <table ll-table [dataSource]="dataSource" [multiTemplateDataRows]="true">
      <ng-container llColumnDef="name">
        <td llCell *llCellDef="let element">{{ element.name }}</td>
      </ng-container>
      <ng-container llColumnDef="detail">
        <td llCell *llCellDef="let element">{{ element.name }} detail</td>
      </ng-container>
      <tr ll-row *llRowDef="let row; columns: ['name']" class="data"></tr>
      <tr ll-row *llRowDef="let row; columns: ['detail']" class="data"></tr>
    </table>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [LlTableImports],
})
class LogComponent {
  readonly rows = signal<Row[]>([]);
  readonly dataSource = new TableDataSource<Row>(this.rows, inject(Injector));
}

describe('LlTable', () => {
  const elements = (fixture: ComponentFixture<unknown>) =>
    Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('tr.data'));
  const texts = (fixture: ComponentFixture<unknown>) => elements(fixture).map(it => it.textContent!.trim());

  async function setup<T extends { rows: ReturnType<typeof signal<Row[]>> }>(type: new () => T, rows: Row[], init?: (list: T) => void) {
    const fixture = TestBed.createComponent(type);
    init?.(fixture.componentInstance);
    fixture.componentInstance.rows.set(rows);
    await fixture.whenStable();
    return fixture;
  }

  /** What a live update does: the list is read again, every row a new object. */
  async function reload<T extends { rows: ReturnType<typeof signal<Row[]>> }>(fixture: ComponentFixture<T>, rows: Row[]) {
    fixture.componentInstance.rows.set(rows);
    await fixture.whenStable();
  }

  it('keeps the rows when the list is read again, and shows what changed', async () => {
    const fixture = await setup(ListComponent, [
      { id: '1', name: 'One' },
      { id: '2', name: 'Two' },
    ]);
    const before = elements(fixture);
    expect(texts(fixture)).toEqual(['One', 'Two']);

    await reload(fixture, [
      { id: '1', name: 'One' },
      { id: '2', name: 'Two, renamed' },
    ]);

    expect(texts(fixture)).toEqual(['One', 'Two, renamed']);
    expect(elements(fixture)).toEqual(before);
    // The row's handlers get the new data, not the one it was drawn with.
    before[1].click();
    expect(fixture.componentInstance.clicked).toEqual({ id: '2', name: 'Two, renamed' });
  });

  it('keeps a row that moves, adds the new one and drops the deleted one', async () => {
    const fixture = await setup(ListComponent, [
      { id: '1', name: 'One' },
      { id: '2', name: 'Two' },
      { id: '3', name: 'Three' },
    ]);
    const [one, , three] = elements(fixture);

    await reload(fixture, [
      { id: '3', name: 'Three' },
      { id: '4', name: 'Four' },
      { id: '1', name: 'One, renamed' },
    ]);

    expect(texts(fixture)).toEqual(['Three', 'Four', 'One, renamed']);
    expect(elements(fixture)[0]).toBe(three);
    expect(elements(fixture)[2]).toBe(one);
  });

  it('draws rows without an id again when they are new objects', async () => {
    const fixture = await setup(ListComponent, [{ name: 'One' }]);
    const [before] = elements(fixture);

    await reload(fixture, [{ name: 'One' }]);

    expect(texts(fixture)).toEqual(['One']);
    expect(elements(fixture)[0]).not.toBe(before);
  });

  it("follows the consumer's own trackBy", async () => {
    const fixture = await setup(ListComponent, [{ id: '1', name: 'One' }], list => (list.trackBy = (_, row) => row.name));
    const [before] = elements(fixture);

    await reload(fixture, [{ id: '2', name: 'One' }]);

    expect(elements(fixture)[0]).toBe(before);
  });

  it('shows both rows of each entry with multiTemplateDataRows, after a new entry too', async () => {
    const fixture = await setup(LogComponent, [{ id: '1', name: 'One' }]);
    expect(texts(fixture)).toEqual(['One', 'One detail']);

    await reload(fixture, [
      { id: '2', name: 'Two' },
      { id: '1', name: 'One, sent again' },
    ]);

    expect(texts(fixture)).toEqual(['Two', 'Two detail', 'One, sent again', 'One, sent again detail']);
  });
});
