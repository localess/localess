import type { Locale } from '@localess/shared';
import { Controller, Get } from '@nestjs/common';

import { SignedIn } from '../../../auth/decorators.js';
import { LocaleService } from '../services/locale.service.js';

/** Every locale a space can add. Read-only: the list is database data, seeded and changed by migrations, nothing of a space. */
@Controller('api/app/locales')
export class LocaleController {
  constructor(private readonly localeService: LocaleService) {}

  @Get()
  @SignedIn()
  findAll(): Promise<Locale[]> {
    return this.localeService.findAll();
  }
}
