import { FormControl } from '@angular/forms';

import { WebhookValidator } from './webhook.validator';

describe('WebhookValidator', () => {
  describe('NAME', () => {
    it('is invalid when empty (required)', () => {
      expect(new FormControl('', WebhookValidator.NAME).hasError('required')).toBe(true);
    });

    it('is invalid when shorter than 2 characters', () => {
      expect(new FormControl('a', WebhookValidator.NAME).hasError('minlength')).toBe(true);
      expect(new FormControl('QA', WebhookValidator.NAME).valid).toBe(true);
    });

    it('is invalid when longer than 50 characters', () => {
      expect(new FormControl('n'.repeat(50), WebhookValidator.NAME).valid).toBe(true);
      expect(new FormControl('n'.repeat(51), WebhookValidator.NAME).hasError('maxlength')).toBe(true);
    });

    it('is valid for a well-formed name', () => {
      expect(new FormControl('My Webhook', WebhookValidator.NAME).valid).toBe(true);
    });
  });

  describe('URL', () => {
    it('is invalid when empty (required)', () => {
      expect(new FormControl('', WebhookValidator.URL).hasError('required')).toBe(true);
    });

    it.each([['ftp://example.com'], ['http://example.com/webhook'], ['not a url']])('is invalid for %s', url => {
      expect(new FormControl(url, WebhookValidator.URL).hasError('webhookUrl')).toBe(true);
    });

    it('is valid for a local http receiver', () => {
      expect(new FormControl('http://localhost:3000/hook', WebhookValidator.URL).valid).toBe(true);
    });

    it('is valid for a well-formed https url', () => {
      expect(new FormControl('https://example.com/webhook', WebhookValidator.URL).valid).toBe(true);
    });
  });

  describe('EVENTS', () => {
    it('is invalid when empty (required)', () => {
      expect(new FormControl(null, WebhookValidator.EVENTS).hasError('required')).toBe(true);
    });

    it('is valid when at least one event is set', () => {
      expect(new FormControl(['content.published'], WebhookValidator.EVENTS).valid).toBe(true);
    });
  });
});
