import { Inject, Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import nodemailer, { Transporter } from 'nodemailer';

import { APP_CONFIG, type AppConfig } from '../../infra/config/config.js';
import { errorMessage } from '../utils/error-message.js';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

/** SMTP mail (replaces the emails Firebase Auth sent). Disabled when LOCALESS_SMTP_URL is unset. */
@Injectable()
export class MailService implements OnApplicationShutdown {
  private readonly logger = new Logger(MailService.name);
  private readonly transport: Transporter | undefined;
  /** Mails sent without the request waiting (`sendInBackground`), awaited by `whenIdle`. */
  private readonly sending = new Set<Promise<void>>();

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    this.transport = config.smtp ? nodemailer.createTransport(config.smtp.url) : undefined;
  }

  get enabled(): boolean {
    return this.transport !== undefined;
  }

  async send(message: MailMessage): Promise<void> {
    if (!this.transport || !this.config.smtp) {
      this.logger.warn(`SMTP is not configured; not sending "${message.subject}"`);
      return;
    }
    await this.transport.sendMail({ from: this.config.smtp.from, ...message });
  }

  /**
   * A notice the request doesn't wait for: nothing without SMTP, and a failure is only logged, under `what` (never the
   * address).
   */
  sendInBackground(message: MailMessage, what: string): void {
    if (!this.enabled) return;
    const sending: Promise<void> = this.send(message)
      .catch(error => this.logger.error(`${what} failed: ${errorMessage(error)}`))
      .finally(() => this.sending.delete(sending));
    this.sending.add(sending);
  }

  /** Resolves when no background mail is being sent (tests, shutdown). */
  async whenIdle(): Promise<void> {
    while (this.sending.size) await Promise.all(this.sending);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.whenIdle();
  }
}
