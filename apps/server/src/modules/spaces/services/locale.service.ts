import type { Locale } from '@localess/shared';
import { Injectable } from '@nestjs/common';

import { toLocale } from '../../../shared/transformers/space.transformer.js';
import { LocaleRepository } from '../repositories/locale.repository.js';

const BY_NAME = new Intl.Collator('en');

/** Every locale a space can add. Read-only: the list is database data, seeded and changed by migrations. */
@Injectable()
export class LocaleService {
  constructor(private readonly localeRepository: LocaleRepository) {}

  /**
   * By name as English sorts it (`Māori` between Manx and Marathi), whatever the database's collation: the embedded
   * Postgres compares code points, which would put it after every other name in M.
   */
  async findAll(): Promise<Locale[]> {
    const all = await this.localeRepository.findAll();
    return all.sort((a, b) => BY_NAME.compare(a.name, b.name) || BY_NAME.compare(a.id, b.id)).map(toLocale);
  }
}
