import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { TranslateBatchData, TranslateBatchResult, TranslateData, TranslateSingleData, TranslateTextResult } from '@localess/shared';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

/** Machine translation (`POST /api/app/spaces/:spaceId/translate`, the server's `TranslateController`). */
@Injectable({ providedIn: 'root' })
export class TranslateService {
  private readonly http = inject(HttpClient);

  /** One text, or with `items` many in one call (batch mode on the same endpoint); `translate` and `translateBatch` fill the body. */
  translateText(spaceId: string, body: TranslateSingleData): Observable<TranslateTextResult>;
  translateText(spaceId: string, body: TranslateBatchData): Observable<TranslateBatchResult>;
  translateText(spaceId: string, body: TranslateData): Observable<TranslateTextResult | TranslateBatchResult> {
    return this.http.post<TranslateTextResult | TranslateBatchResult>(`/api/app/spaces/${spaceId}/translate`, body);
  }

  translate(spaceId: string, data: TranslateSingleData): Observable<string> {
    const body: TranslateSingleData = { sourceLocale: data.sourceLocale, targetLocale: data.targetLocale, content: data.content };
    if (data.format) {
      body.format = data.format;
    }
    return this.translateText(spaceId, body).pipe(map(it => it.content));
  }

  /** Translate many fields in one call: passing `items` selects batch mode on the same endpoint. */
  translateBatch(spaceId: string, data: TranslateBatchData): Observable<TranslateBatchResult> {
    return this.translateText(spaceId, {
      sourceLocale: data.sourceLocale,
      targetLocale: data.targetLocale,
      items: data.items,
    });
  }
}
