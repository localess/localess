import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

import { SECRET_BOX, type SecretBox } from '../../infra/secrets/secret-box.js';
import { SealedValueRepository } from '../repositories/sealed-value.repository.js';
import { errorMessage } from '../utils/error-message.js';

/**
 * After a key rotation, moves every sealed value to the current key at boot (`localess secret:reseal` does the same by
 * hand). Only with previous keys (LOCALESS_SECRET_KEY_PREVIOUS, later lines of secret.key): any other boot runs no
 * query. In the background: the server answers meanwhile, and the previous keys still open what isn't moved yet.
 * Never fails the boot; a value no key opens is left as it is, with a warning.
 */
@Injectable()
export class SecretResealService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(SecretResealService.name);
  private running: Promise<void> | undefined;

  constructor(
    @Inject(SECRET_BOX) private readonly secretBox: SecretBox,
    private readonly sealedValueRepository: SealedValueRepository,
  ) {}

  onApplicationBootstrap(): void {
    if (this.secretBox.keyIds.length < 2) return;
    this.running = this.reseal().finally(() => (this.running = undefined));
  }

  /** Resolves when the boot's reseal (if any) is done (tests, shutdown). */
  async whenIdle(): Promise<void> {
    await this.running;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.whenIdle();
  }

  private async reseal(): Promise<void> {
    try {
      const result = await this.sealedValueRepository.reseal(this.secretBox);
      if (result.moved) this.logger.log(`Sealed ${result.moved} value(s) again with the current key ${this.secretBox.currentKeyId}`);
      for (const label of result.unreadable) {
        this.logger.warn(
          `Can't open ${label} with any key of this server: add the key that sealed it to LOCALESS_SECRET_KEY_PREVIOUS, or enter it again`,
        );
      }
    } catch (error) {
      this.logger.error(`Sealing the saved secrets again with the current key failed: ${errorMessage(error)}`);
    }
  }
}
