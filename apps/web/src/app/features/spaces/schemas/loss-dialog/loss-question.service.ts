import { HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { SchemaService } from '@core/services/schema.service';
import { possibleLosses, Schema, SchemaChangeLoss, SchemaLoss, SchemaLossCheck, schemaLossEffect, SchemaType } from '@localess/shared';
import { DIALOG_WIDTH_LG } from '@shared/components/dialog/dialog-width';
import { HlmDialogService } from '@spartan-ng/helm/dialog';
import { catchError, map, Observable, of, switchMap, take } from 'rxjs';

import { LossDialogComponent } from './loss-dialog.component';
import { describeLoss, fieldsOf, LossDialogContext, LossDialogResult } from './loss-dialog.model';

/** Before a schema is saved, by its editor or the enum's: whether to go on when documents lose something by it. */
@Injectable({ providedIn: 'root' })
export class LossQuestionService {
  private readonly schemaService = inject(SchemaService);
  private readonly dialog = inject(HlmDialogService);

  /**
   * Whether to save `change` (the fields, or an enum's values) of `stored`, the schema as the editor read it: asks when
   * documents hold content the website would lose, saying which. Answers the losses accepted, for the save to name (the
   * server refuses any other), none when there is nothing to ask, or `undefined` not to save. The server compares with
   * the stored schema (a colleague's change included); when it can't say, only a loss the editor sees itself is asked
   * about, uncounted.
   */
  confirm(spaceId: string, stored: Schema, change: SchemaLossCheck, schemas: Schema[]): Observable<SchemaChangeLoss[] | undefined> {
    const after: Schema = stored.type === SchemaType.ENUM ? { ...stored, values: change.values } : { ...stored, fields: change.fields };
    return this.schemaService.findLosses(spaceId, stored.id, change).pipe(
      catchError((err: unknown): Observable<(SchemaChangeLoss & Partial<Pick<SchemaLoss, 'documents'>>)[]> => {
        // What the server refuses, the save refuses too, with the reason.
        const refused = err instanceof HttpErrorResponse && err.status === 400;
        return of(refused ? [] : this.seenHere(stored, after, schemas));
      }),
      switchMap(losses => {
        if (!losses.length) return of([]);
        const items = losses.map(it => ({
          label: describeLoss(it, stored, after, schemas),
          documents: it.documents,
          effect: schemaLossEffect(it),
          untilSaved: it.reason === 'untranslated',
        }));
        const offerDeprecation = this.neverDeprecated(stored, losses);
        return this.dialog
          .open<LossDialogResult, LossDialogContext>(LossDialogComponent, {
            context: { items, offerDeprecation },
            contentClass: DIALOG_WIDTH_LG,
          })
          .closed$.pipe(
            take(1),
            map(it => (it === true ? losses : undefined)),
          );
      }),
    );
  }

  /** Whether one of the fields or values that go is deleted while still in use, without having been deprecated first. */
  private neverDeprecated(stored: Schema, losses: SchemaChangeLoss[]): 'field' | 'value' | undefined {
    const values = stored.type === SchemaType.ENUM ? (stored.values ?? []) : [];
    for (const it of losses) {
      if (it.reason === 'field-removed' && !fieldsOf(stored).find(field => field.name === it.field)?.deprecated) return 'field';
      if (it.reason === 'value-removed' && !values.find(value => value.value === it.value)?.deprecated) return 'value';
    }
    return undefined;
  }

  /** What this schema can lose, whether or not a document holds anything there. */
  private seenHere(stored: Schema, after: Schema, schemas: Schema[]): SchemaChangeLoss[] {
    const before = new Map([...schemas, stored].map(it => [it.name, it]));
    return possibleLosses(before, new Map([...before, [after.name, after]]))
      .filter(it => it.schema === stored.name)
      .map(it => it.loss);
  }
}
