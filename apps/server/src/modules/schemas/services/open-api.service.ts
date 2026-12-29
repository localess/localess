import { Injectable } from '@nestjs/common';
import type { OpenAPIObject } from 'openapi3-ts/oas30';

import { SpaceLookupRepository } from '../../../shared/repositories/space-lookup.repository.js';
import { schemasByName } from '../../../shared/transformers/schema.transformer.js';
import { SchemaRepository } from '../repositories/schema.repository.js';
import { generateOpenApi } from '../utils/open-api.js';

/** The OpenAPI document of a space's schemas, for the Management API (the CLI generates types from it). */
@Injectable()
export class OpenApiService {
  constructor(
    private readonly schemaRepository: SchemaRepository,
    private readonly spaceLookupRepository: SpaceLookupRepository,
  ) {}

  /** `undefined` when the space is not there. */
  async find(spaceId: string): Promise<OpenAPIObject | undefined> {
    if (!(await this.spaceLookupRepository.exists(spaceId))) return undefined;
    return generateOpenApi(schemasByName(await this.schemaRepository.findAllInByteOrder(spaceId)));
  }
}
