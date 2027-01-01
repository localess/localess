import { HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { SchemaService } from '@core/services/schema.service';
import { possibleLosses, Schema, SchemaChangeLoss, SchemaLoss, SchemaLossCheck, schemaLossEffect, SchemaType } from '@localess/shared';
import { DIALOG_WIDTH_LG } from '@shared/components/dialog/dialog-width';
import { schemaFieldKindDescriptions } from '@shared/models/schema.model';
import { HlmDialogService } from '@spartan-ng/helm/dialog';
import { catchError, map, Observable, of, switchMap, take } from 'rxjs';

import { LossDialogComponent } from './loss-dialog.component';
import { describeLoss, fieldsOf, KindChange, LossAnswer, LossDialogContext, LossDialogResult } from './loss-dialog.model';

/** Before a schema is saved, by its editor or the enum's: whether to go on when documents lose something by it. */
@Injectable({ providedIn: 'root' })
export class LossQuestionService {
  private readonly schemaService = inject(SchemaService);
  private readonly dialog = inject(HlmDialogService);

  /**
   * Whether to save `change` (the fields, or an enum's values) of `stored`, the schema as the editor read it: asks when
   * documents hold content the website would lose, saying which. Answers the losses accepted, for the save to name (the
   * server refuses any other), none when there is nothing to ask; or which of the fields or values that go to keep,
   * deprecated; or `undefined` not to save. The server compares with
   * the stored schema (a colleague's change included); when it can't say, only a loss the editor sees itself is asked
   * about, uncounted.
   */
  confirm(spaceId: string, stored: Schema, change: SchemaLossCheck, schemas: Schema[]): Observable<LossAnswer | undefined> {
    const after: Schema = stored.type === SchemaType.ENUM ? { ...stored, values: change.values } : { ...stored, fields: change.fields };
    return this.schemaService.findLosses(spaceId, stored.id, change).pipe(
      catchError((err: unknown): Observable<(SchemaChangeLoss & Partial<Pick<SchemaLoss, 'documents'>>)[]> => {
        // What the server refuses, the save refuses too, with the reason.
        const refused = err instanceof HttpErrorResponse && err.status === 400;
        return of(refused ? [] : this.seenHere(stored, after, schemas));
      }),
      switchMap(losses => {
        if (!losses.length) return of<LossAnswer>({ action: 'save', acceptedLosses: [] });
        const items = losses.map(it => ({
          label: describeLoss(it, stored, after, schemas),
          documents: it.documents,
          effect: schemaLossEffect(it),
          untilSaved: it.reason === 'untranslated',
        }));
        const names = this.neverDeprecated(stored, losses);
        return this.dialog
          .open<LossDialogResult, LossDialogContext>(LossDialogComponent, {
            context: {
              items,
              offerDeprecation: names.length ? (stored.type === SchemaType.ENUM ? 'value' : 'field') : undefined,
              kindChanges: this.kindChanges(stored, after, losses),
            },
            contentClass: DIALOG_WIDTH_LG,
          })
          .closed$.pipe(
            take(1),
            map((it): LossAnswer | undefined => {
              if (it === 'save') return { action: 'save', acceptedLosses: losses };
              return it === 'deprecate' ? { action: 'deprecate', names } : undefined;
            }),
          );
      }),
    );
  }

  /**
   * The fields (by name) or values that go while still in use without having been deprecated first. Only those the editor
   * knows: a colleague's can not be brought back from here.
   */
  private neverDeprecated(stored: Schema, losses: SchemaChangeLoss[]): string[] {
    const values = stored.type === SchemaType.ENUM ? (stored.values ?? []) : [];
    const names = losses.flatMap(it => {
      if (it.reason === 'field-removed')
        return fieldsOf(stored).some(field => field.name === it.field && !field.deprecated) ? [it.field] : [];
      if (it.reason === 'value-removed') return values.some(value => value.value === it.value && !value.deprecated) ? [it.value] : [];
      return [];
    });
    return [...new Set(names)];
  }

  /** The fields that change their kind, each once, by display names; a deprecated one is on its way out already. */
  private kindChanges(stored: Schema, after: Schema, losses: SchemaChangeLoss[]): KindChange[] {
    const changed = new Set(losses.flatMap(it => (it.reason === 'kind-changed' || it.reason === 'kind-mismatch' ? [it.field] : [])));
    return fieldsOf(stored).flatMap(before => {
      const next = changed.has(before.name) && !before.deprecated ? fieldsOf(after).find(it => it.name === before.name) : undefined;
      return next && next.kind !== before.kind
        ? [{ field: before.displayName || before.name, kind: schemaFieldKindDescriptions[next.kind].name }]
        : [];
    });
  }

  /** What this schema can lose, whether or not a document holds anything there. */
  private seenHere(stored: Schema, after: Schema, schemas: Schema[]): SchemaChangeLoss[] {
    const before = new Map([...schemas, stored].map(it => [it.name, it]));
    return possibleLosses(before, new Map([...before, [after.name, after]]))
      .filter(it => it.schema === stored.name)
      .map(it => it.loss);
  }
}
