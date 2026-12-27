import { WebhookEvent } from '@localess/shared';
import { Inject, Injectable } from '@nestjs/common';

import { newUuid } from '../../../infra/database/id.js';
import { SECRET_BOX, type SecretBox } from '../../../infra/secrets/secret-box.js';
import { sealWebhookHeaders, sealWebhookSecret } from '../../../shared/utils/webhook-secrets.js';
import { toWebhookSecret } from '../../../shared/utils/webhook-signature.js';
import { WebhookImportRepository } from '../repositories/webhook-import.repository.js';
import { knownValues, obj, str, timestamps } from '../utils/firebase-docs.js';
import type { ImportStage } from '../utils/firebase-import.utils.js';

/**
 * Stage 5: the webhooks, disabled: both environments may run in parallel. Their secret and header values are stored
 * sealed; without a secret key on this server they are left out, with a warning.
 */
@Injectable()
export class WebhookImportService {
  constructor(
    private readonly webhookImportRepository: WebhookImportRepository,
    @Inject(SECRET_BOX) private readonly secretBox: SecretBox,
  ) {}

  /** Answers the count. */
  async import(stage: ImportStage): Promise<number> {
    const hookDocs = await stage.client.list(stage.sourceSpaceId, 'webhooks');
    for (const doc of hookDocs) {
      const name = str(doc['name']) ?? doc.id;
      const events = knownValues(WebhookEvent, doc['events']);
      for (const it of events.dropped) stage.warn(`${name}: unknown event ${it}, dropped`);
      let secret = str(doc['secret']);
      // Only text values (delivery dropped any other); none is null, as the column.
      const textHeaders = Object.entries(obj<Record<string, unknown>>(doc['headers']) ?? {}).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      );
      let headers = textHeaders.length ? Object.fromEntries(textHeaders) : null;
      if ((secret || headers) && !this.secretBox.available) {
        stage.warn(`${name}: its secret and headers are left out (no secret key on this server to store them); enter them again`);
        secret = null;
        headers = null;
      }
      // Signed deliveries now follow Standard Webhooks: the same key, a new signature format.
      if (secret) stage.warn(`${name}: signed; regenerate its secret and update the receiver (new signature format)`);
      const id = newUuid(timestamps(doc).createdAt);
      await this.webhookImportRepository.insert({
        id,
        spaceId: stage.spaceId,
        name: str(doc['name']) ?? 'Webhook',
        url: str(doc['url']) ?? '',
        enabled: false,
        events: events.kept,
        headers: headers && sealWebhookHeaders(this.secretBox, id, headers),
        secret: secret ? sealWebhookSecret(this.secretBox, id, toWebhookSecret(secret)) : undefined,
        ...timestamps(doc),
      });
    }
    return hookDocs.length;
  }
}
