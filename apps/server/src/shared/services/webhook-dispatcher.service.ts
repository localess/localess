import { randomUUID } from 'node:crypto';

import {
  type ContentWebhookEvent,
  type ContentWebhookPayloadData,
  type TranslationWebhookEvent,
  WebhookErrorType,
  WebhookEvent,
  type WebhookPayload,
  type WebhookPayloadData,
  WebhookStatus,
} from '@localess/shared';
import { Inject, Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';

import { APP_CONFIG, type AppConfig } from '../../infra/config/config.js';
import { newUuid } from '../../infra/database/id.js';
import { SECRET_BOX, type SecretBox } from '../../infra/secrets/secret-box.js';
import type { WebhookEntity } from '../entities/webhook.entity.js';
import type { WebhookLogEntity, WebhookLogInsertEntity } from '../entities/webhook-log.entity.js';
import { WebhookDeliveryRepository } from '../repositories/webhook-delivery.repository.js';
import { errorMessage } from '../utils/error-message.js';
import { checkWebhookUrl, postWebhook, sanitizeWebhookHeaders } from '../utils/webhook-request.js';
import { openWebhookHeaders, openWebhookSecret } from '../utils/webhook-secrets.js';
import { signWebhook } from '../utils/webhook-signature.js';
import { maskWebhookUrl } from '../utils/webhook-url.js';

const MAX_RESPONSE_BODY_LENGTH = 4096;
const TIMEOUT_MS = 30_000;
/** How long `dispatchLater` waits for the next change before it tells about all of them. */
const LATER_MS = 10_000;

/** The log of a POST, with the id it was given. */
type SentLog = WebhookLogInsertEntity & { id: string };

/**
 * Delivers webhook events (ported from functions/src/utils/webhook-utils.ts): one POST per enabled
 * webhook subscribed to the event, signed when it has a secret (Standard Webhooks: `webhook-id`,
 * `webhook-timestamp`, `webhook-signature`), SSRF-checked, logged to
 * `webhook_logs`. Deliveries run after the request that caused them has answered; shutdown waits for
 * the ones in flight. The secret and header values are opened just before the request; when this server can't open
 * them (the secret key changed), nothing is sent and the log says why (`secret`). A failed delivery is not tried again by
 * itself (docs/roadmap/webhook-retries.md); `resend` does it when a space admin asks.
 */
@Injectable()
export class WebhookDispatcher implements OnApplicationShutdown {
  private readonly logger = new Logger(WebhookDispatcher.name);
  private readonly inFlight = new Set<Promise<void>>();
  /** What `dispatchLater` still has to send, by space and event. */
  private readonly later = new Map<string, { timer: NodeJS.Timeout; send: () => void }>();

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly webhookDeliveryRepository: WebhookDeliveryRepository,
    @Inject(SECRET_BOX) private readonly secretBox: SecretBox,
  ) {}

  /** Fire-and-forget: never throws, never delays the caller. A content event carries the content's id and full slug. */
  dispatch(spaceId: string, event: ContentWebhookEvent, data: ContentWebhookPayloadData): void;
  /** Fire-and-forget: never throws, never delays the caller. A translation event carries no data. */
  dispatch(spaceId: string, event: TranslationWebhookEvent): void;
  dispatch(spaceId: string, event: WebhookEvent, data: WebhookPayloadData = {}): void {
    // The signatures above pair each event with its data.
    const payload = { event, spaceId, timestamp: new Date().toISOString(), data } as WebhookPayload;
    const delivery = this.deliverAll(payload)
      .catch(error => this.logger.error(`Webhook dispatch for ${event} failed: ${error}`))
      .finally(() => this.inFlight.delete(delivery));
    this.inFlight.add(delivery);
  }

  /**
   * One event for a series of changes (Translate Locale saves step by step): sent once none came for ten seconds, or at
   * shutdown. Kept in memory: a crash within those seconds loses it.
   */
  dispatchLater(spaceId: string, event: TranslationWebhookEvent): void {
    const key = `${spaceId}:${event}`;
    clearTimeout(this.later.get(key)?.timer);
    const send = () => {
      this.later.delete(key);
      this.dispatch(spaceId, event);
    };
    this.later.set(key, { timer: setTimeout(send, LATER_MS).unref(), send });
  }

  /**
   * Sends the event of `log` again, to the webhook as it is now (URL, headers, secret), enabled or not: someone asked for
   * it. The same event, data and `webhook-id`, so a receiver can tell it had it; the signature and its time are new.
   * `occurredAt` is when the event was first sent. Waits for the answer; resolves with the id of the new log.
   */
  async resend(webhook: WebhookEntity, log: Pick<WebhookLogEntity, 'event' | 'data' | 'deliveryId'>, occurredAt: Date): Promise<string> {
    const { event, data, deliveryId } = log;
    const payload = { event, spaceId: webhook.spaceId, timestamp: occurredAt.toISOString(), data } as WebhookPayload;
    const sent = await this.send(webhook, payload, deliveryId);
    await this.webhookDeliveryRepository.saveLog(webhook.spaceId, sent);
    return sent.id;
  }

  /** Sends what waits, and resolves when every dispatched delivery has finished (tests, shutdown). */
  async whenIdle(): Promise<void> {
    for (const { timer, send } of [...this.later.values()]) {
      clearTimeout(timer);
      send();
    }
    while (this.inFlight.size) await Promise.allSettled([...this.inFlight]);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.whenIdle();
  }

  private async deliverAll(payload: WebhookPayload): Promise<void> {
    const targets = await this.webhookDeliveryRepository.findTargets(payload.spaceId, payload.event);
    await Promise.allSettled(targets.map(webhook => this.deliver(webhook, payload)));
  }

  private async deliver(webhook: WebhookEntity, payload: WebhookPayload): Promise<void> {
    const log = await this.send(webhook, payload, randomUUID());
    try {
      await this.webhookDeliveryRepository.saveLog(payload.spaceId, log);
    } catch (error) {
      this.logger.error(`Could not log webhook delivery ${log.deliveryId}: ${errorMessage(error)}`);
    }
  }

  /** One POST; answers its log, for the caller to save. */
  private async send(webhook: WebhookEntity, payload: WebhookPayload, deliveryId: string): Promise<SentLog> {
    const startTime = Date.now();
    const payloadJson = JSON.stringify(payload);
    const requestSize = Buffer.byteLength(payloadJson, 'utf8');
    const timestamp = Math.floor(startTime / 1000);
    const base = {
      id: newUuid(),
      webhookId: webhook.id,
      event: payload.event,
      // Logged without its query values: they are often the destination's credentials.
      url: maskWebhookUrl(webhook.url),
      requestSize,
      deliveryId,
      data: payload.data,
    };

    let secret: string | undefined;
    let custom: Record<string, string>;
    try {
      secret = openWebhookSecret(this.secretBox, webhook);
      custom = openWebhookHeaders(this.secretBox, webhook);
    } catch {
      // Without its signature or credentials the request would be wrong: none is sent.
      return {
        ...base,
        status: WebhookStatus.FAILURE,
        errorType: WebhookErrorType.SECRET,
        errorMessage:
          "The webhook's signing secret or a header value can't be decrypted on this server (the secret key changed): create a new secret, or enter the headers again",
        duration: Date.now() - startTime,
      };
    }
    const headers: Record<string, string> = {
      ...sanitizeWebhookHeaders(custom),
      'Content-Type': 'application/json',
      'User-Agent': 'Localess-Webhook/1.0',
      'webhook-id': deliveryId,
      'webhook-timestamp': String(timestamp),
      'X-Webhook-Event': payload.event,
    };
    if (secret) headers['webhook-signature'] = signWebhook(secret, deliveryId, timestamp, payloadJson);

    try {
      const checked = checkWebhookUrl(webhook.url, this.config.webhookAllowInternal);
      if (!checked.ok) throw Object.assign(new Error(`Webhook URL is not allowed: ${checked.reason}`), { code: 'EBLOCKEDURL' });
      const response = await postWebhook(checked.url, {
        headers,
        body: payloadJson,
        timeoutMs: TIMEOUT_MS,
        maxBodyBytes: MAX_RESPONSE_BODY_LENGTH,
        allowInternal: this.config.webhookAllowInternal,
      });
      // A 3xx is a failure: redirects are not followed, so the log shows where it pointed.
      const ok = response.status >= 200 && response.status < 300;
      return {
        ...base,
        status: ok ? WebhookStatus.SUCCESS : WebhookStatus.FAILURE,
        errorType: ok ? null : WebhookErrorType.HTTP,
        statusCode: response.status,
        statusText: response.statusText,
        duration: Date.now() - startTime,
        ...(response.body ? { responseBody: response.body, responseBodyTruncated: response.bodyTruncated } : {}),
      };
    } catch (error) {
      const err = error as Error;
      const isTimeout = err.name === 'TimeoutError' || err.name === 'AbortError';
      return {
        ...base,
        status: WebhookStatus.FAILURE,
        errorType: isTimeout ? WebhookErrorType.TIMEOUT : WebhookErrorType.NETWORK,
        errorMessage: err.message,
        duration: Date.now() - startTime,
      };
    }
  }
}
