# Webhook retries and failure notices (TODO)

> Status: to do (2026-12-29), left out of 5.3.0 on purpose. Related: [Webhooks](../webhooks.md) ·
> [Background jobs](../server/architecture.md#background-jobs) · [Email settings](../deployment/configuration.md)

A webhook event is sent once. A space admin sees a failed one in the webhook's logs and sends it again by hand ("Send
Again", 5.3.0), which is what fixing a receiver needs. Nothing happens by itself.

## What is missing

- **Automatic retries:** a receiver that is down for a minute misses the event until someone looks.
- **A crash loses events:** they wait in the server's memory (`WebhookDispatcher`). One published just before a crash is
  not sent and has no log, so it can't be sent again either. An orderly stop waits for the deliveries in flight.
- **Nobody is told:** a webhook that has failed for days looks like any other in the list; only its logs show it.

## Automatic retries, as proposed

- **Saved with the change:** a table `webhook_deliveries` (webhook, event, data, the event's time, tries so far, next
  try), written in the transaction of the publish or save, so neither a crash nor a restart loses an event. The first try goes out
  at once, as today.
- **About a day of tries:** at once, then after 10 seconds, 1 minute, 5 minutes, 30 minutes, 2 hours, 6 hours and
  15 hours, with some randomness. [Standard Webhooks](https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md)
  recommends several days; an old "content changed" is rarely useful.
- **One instance sends a try:** the first to move the next try ahead, as with `background_jobs`. A server that runs on
  request goes on at its next start.
- **The same `webhook-id`** for every try, as "Send Again" does already.
- **Waiting repeats are replaced:** the same event of the same document waits once, so an outage doesn't pile them up.
- **Not tried again:** a URL that is not allowed, a secret this server can't decrypt, an answer `410 Gone`. Disabling a
  webhook drops what waits.
- **Logs:** one row per event with its tries inside, and when the next one is.

## Failure notices, as proposed

- A "Failing" badge in the webhooks list, from the last delivery.
- An email to the space admins when a webhook starts to fail for good (not one per event), and maybe one when it works
  again. Only with SMTP configured.

## To decide

- Whether a webhook that fails for days is disabled by itself: one that switches itself off can surprise more than the
  failures do.
- Who gets the email, and whether a space admin can turn it off.
