import type { SecretBox } from '../../infra/secrets/secret-box.js';
import type { WebhookEntity } from '../entities/webhook.entity.js';

/**
 * A webhook's signing secret and custom header values are credentials: stored sealed with the `SecretBox`, opened only
 * to deliver. Each is sealed with its webhook and field as associated data, so a value copied into another webhook or
 * header doesn't open. A header's name is lowercased there: renaming its case keeps its value.
 */
export const webhookSecretAad = (webhookId: string): string => `webhook:${webhookId}:secret`;
export const webhookHeaderAad = (webhookId: string, name: string): string => `webhook:${webhookId}:header:${name.toLowerCase()}`;

export function sealWebhookSecret(box: SecretBox, webhookId: string, secret: string): string {
  return box.seal(secret, webhookSecretAad(webhookId));
}

/** Seals each value; the names stay as they are (the API answers them). */
export function sealWebhookHeaders(box: SecretBox, webhookId: string, headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, box.seal(value, webhookHeaderAad(webhookId, name))]));
}

/** The signing secret, undefined when it has none; throws `SecretUnreadableError` when this server can't open it. */
export function openWebhookSecret(box: SecretBox, webhook: Pick<WebhookEntity, 'id' | 'secret'>): string | undefined {
  return webhook.secret ? box.open(webhook.secret, webhookSecretAad(webhook.id)) : undefined;
}

/** The custom headers with their values; throws `SecretUnreadableError` when this server can't open one. */
export function openWebhookHeaders(box: SecretBox, webhook: Pick<WebhookEntity, 'id' | 'headers'>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(webhook.headers ?? {}).map(([name, value]) => [name, box.open(value, webhookHeaderAad(webhook.id, name))]),
  );
}
