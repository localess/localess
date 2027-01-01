import {
  isSchemaInUse,
  type Schema,
  type SchemaChangeLoss,
  type SchemaDeprecation,
  type SchemaExport,
  type SchemaField,
  type SchemaLeftOut,
  type SchemaLoss,
  type SchemaLossCheck,
  type SchemaPushLosses,
  SchemaType,
  type SchemaUsage,
  storedField,
  withoutIdleDeprecation,
} from '@localess/shared';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';

import type { SchemaEntity } from '../../../shared/entities/schema.entity.js';
import { SpaceLookupRepository } from '../../../shared/repositories/space-lookup.repository.js';
import { schemasByName, toSchema } from '../../../shared/transformers/schema.transformer.js';
import { checkSchemaFields, docSchemaToExport, planSchemaPush, type SchemaPushPlan } from '../../../shared/utils/schema.utils.js';
import {
  type AcceptedLosses,
  type NewSchema,
  type PushOutcome,
  type SchemaColumns,
  SchemaRepository,
} from '../repositories/schema.repository.js';
import { inUseMessage } from '../utils/schema-conflicts.js';

/** Refuses (400) the schemas whose fields break a rule across fields, saying which. */
function requireValidFields(
  schemas: { name: string; type: SchemaType | `${SchemaType}`; previewField?: string | null; fields?: SchemaField[] | null }[],
  types: ReadonlyMap<string, SchemaType>,
): void {
  const invalid = schemas
    .filter(it => it.type !== SchemaType.ENUM)
    .map(it => ({ name: it.name, problems: checkSchemaFields(it, types) }))
    .filter(it => it.problems.length);
  if (invalid.length)
    throw new BadRequestException(invalid.map(it => `Schema '${it.name}' is not valid: ${it.problems.join('; ')}`).join('. '));
}

/** The schemas a plan writes as if they were stored: what a push says nothing about is empty. */
function pushedSchemas({ creates, updates }: SchemaPushPlan): Schema[] {
  return [...creates, ...updates].map(({ id: name, ...pushed }) => ({ ...pushed, id: '', name, createdAt: '', updatedAt: '' }));
}

function found(entity: SchemaEntity | undefined): Schema {
  if (!entity) throw new NotFoundException('Schema not found');
  return toSchema(entity);
}

/**
 * Schemas of a space. Routes use the UUID `id`; `name` is what content and fields refer to, unique per space. Every
 * route checks the space first, then the schema; a write checks its rules, writes and reads the schema again (the
 * repository checks them again under the row's lock).
 */
@Injectable()
export class SchemaService {
  constructor(
    private readonly schemaRepository: SchemaRepository,
    private readonly spaceLookupRepository: SpaceLookupRepository,
  ) {}

  async findAll(spaceId: string, type?: SchemaType): Promise<Schema[]> {
    await this.requireSpace(spaceId);
    return (await this.schemaRepository.findAll(spaceId, type)).map(toSchema);
  }

  async findOne(spaceId: string, schemaId: string): Promise<Schema> {
    return this.requireSchema(spaceId, schemaId);
  }

  /** What uses the schema by name: while anything does, it can be neither renamed nor deleted. */
  async findUsage(spaceId: string, schemaId: string): Promise<SchemaUsage> {
    return this.schemaRepository.findUsage(spaceId, (await this.requireSchema(spaceId, schemaId)).name);
  }

  /**
   * What the website loses once these fields, or an enum's values, are saved: compared with what is stored, a
   * colleague's change since the editor read it included. For the editor to say before it saves, and to accept with the
   * update.
   */
  async findLosses(spaceId: string, schemaId: string, { fields = [], values = [] }: SchemaLossCheck): Promise<SchemaLoss[]> {
    const stored = await this.requireSchema(spaceId, schemaId);
    const changed = stored.type === SchemaType.ENUM ? { ...stored, values } : { ...stored, fields };
    return (await this.schemaRepository.findLosses(spaceId, [changed], await this.locales(spaceId))).flatMap(it => it.losses);
  }

  /** What still uses what is deprecated in the space's schemas: with nothing left, it can be deleted. */
  async findDeprecations(spaceId: string): Promise<SchemaDeprecation[]> {
    await this.requireSpace(spaceId);
    return this.schemaRepository.findDeprecations(spaceId, await this.locales(spaceId));
  }

  /**
   * Refused (409) when the name is taken, or takes the type name of another schema (`schemaTypeName`). An enum that fields
   * already name starts with the options documents have chosen of it.
   */
  async create(spaceId: string, input: NewSchema): Promise<Schema> {
    await this.requireSpace(spaceId);
    return this.findSchema(spaceId, await this.schemaRepository.create(spaceId, input, await this.locales(spaceId)));
  }

  /**
   * Replaces the editable fields; absent ones are cleared (the UI's `deleteField()`). Only what the schema's type has
   * is stored: fields and the preview field for ROOT and NODE, values for ENUM (the type never changes). The fields
   * must keep the rules across fields (400, saying which); the schemas they refer to stay locked until the write
   * commits. Refused (409, saying what) when documents lose content by it that `acceptedLosses` does not name, as
   * `findLosses` answered it.
   */
  async update(
    spaceId: string,
    schemaId: string,
    input: Omit<SchemaColumns, 'type'> & { acceptedLosses?: SchemaChangeLoss[] },
  ): Promise<Schema> {
    const { name, type } = await this.requireSchema(spaceId, schemaId);
    const component = type !== SchemaType.ENUM;
    const values = {
      displayName: input.displayName || null,
      description: input.description || null,
      labels: input.labels?.length ? input.labels : null,
      previewField: (component && input.previewField) || null,
      fields: (component && input.fields?.map(storedField)) || null,
      values: (!component && input.values?.map(withoutIdleDeprecation)) || null,
      deprecated: input.deprecated ?? false,
      // Its message goes with it.
      deprecatedDescription: (input.deprecated && input.deprecatedDescription) || null,
    };
    requireValidFields([{ name, type, ...values }], await this.types(spaceId));
    const rules = { accepted: input.acceptedLosses ?? [], locales: await this.locales(spaceId) };
    await this.schemaRepository.update(spaceId, schemaId, values, rules);
    return this.findSchema(spaceId, schemaId);
  }

  /**
   * Changes the name; the id stays. Refused (409, saying where) while the schema is in use: the fields of other schemas
   * and the contents refer to it by name, and are not rewritten. The repository checks again under the row's lock. A name
   * taken, or one that takes another schema's type name (`schemaTypeName`), is refused (409).
   */
  async rename(spaceId: string, schemaId: string, name: string): Promise<Schema> {
    await this.requireUnused(spaceId, schemaId);
    await this.schemaRepository.rename(spaceId, schemaId, name);
    return this.findSchema(spaceId, schemaId);
  }

  /** Refused (409, saying where) while the schema is in use, as a rename. */
  async remove(spaceId: string, schemaId: string): Promise<void> {
    await this.requireUnused(spaceId, schemaId);
    await this.schemaRepository.delete(spaceId, schemaId);
  }

  // The public API (developers and the CLI) addresses schemas by name; `undefined` when the space is not there.

  /** The schema export, in byte order of the name. */
  async export(spaceId: string): Promise<SchemaExport[] | undefined> {
    if (!(await this.spaceLookupRepository.exists(spaceId))) return undefined;
    return (await this.schemaRepository.findAllInByteOrder(spaceId)).map(entity => docSchemaToExport(entity.name, toSchema(entity)));
  }

  /** What a push would create and update, with the errors that block it; `undefined` for an unknown space. */
  async planPush(spaceId: string, pushed: SchemaExport[]): Promise<SchemaPushPlan | undefined> {
    if (!(await this.spaceLookupRepository.exists(spaceId))) return undefined;
    return planSchemaPush(schemasByName(await this.schemaRepository.findAllInByteOrder(spaceId)), pushed);
  }

  /** `findDeprecations`; `undefined` for an unknown space. */
  async exportDeprecations(spaceId: string): Promise<SchemaDeprecation[] | undefined> {
    if (!(await this.spaceLookupRepository.exists(spaceId))) return undefined;
    return this.schemaRepository.findDeprecations(spaceId, await this.locales(spaceId));
  }

  /** What the website loses once the whole plan is applied, by schema; those that lose nothing left out. */
  async findPushLosses(spaceId: string, plan: SchemaPushPlan): Promise<SchemaPushLosses[]> {
    return this.schemaRepository.findLosses(spaceId, pushedSchemas(plan), await this.locales(spaceId));
  }

  /** The schemas of the space that a push of `pushed` leaves out, and what uses each once its plan is applied. */
  async findLeftOut(spaceId: string, pushed: SchemaExport[], plan: SchemaPushPlan): Promise<SchemaLeftOut[]> {
    const names = new Set(pushed.map(it => it.id));
    const others = (await this.schemaRepository.findAllInByteOrder(spaceId)).map(it => it.name).filter(it => !names.has(it));
    return this.schemaRepository.findLeftOut(spaceId, others, pushedSchemas(plan));
  }

  /**
   * The errors when the plan no longer holds (nothing is written then): since it was made a new name was taken, or a
   * schema its fields refer to went. `losses` when that is why: what documents lose by it (`findPushLosses`) that
   * `accepted` does not name. Else which of the schemas `deleteUnused` went with it, and which were kept.
   */
  async applyPush(spaceId: string, plan: SchemaPushPlan, accepted: AcceptedLosses[], deleteUnused: string[]): Promise<PushOutcome> {
    const rules = { accepted, deleteUnused, locales: await this.locales(spaceId) };
    return this.schemaRepository.applyPushPlan(spaceId, plan, pushedSchemas(plan), rules);
  }

  /** The locales the space serves content in. */
  private async locales(spaceId: string): Promise<string[]> {
    return ((await this.spaceLookupRepository.findOne(spaceId))?.spaceLocales ?? []).map(it => it.localeId);
  }

  /** 404 "Space not found" when the space is not there: every App API route checks it first. */
  private async requireSpace(spaceId: string): Promise<void> {
    if (!(await this.spaceLookupRepository.exists(spaceId))) throw new NotFoundException('Space not found');
  }

  /** The space first, then its schema (404 "Schema not found", also for a schema of another space). */
  private async requireSchema(spaceId: string, schemaId: string): Promise<Schema> {
    await this.requireSpace(spaceId);
    return this.findSchema(spaceId, schemaId);
  }

  /** The schema, unless anything uses it by name (409, saying where). */
  private async requireUnused(spaceId: string, schemaId: string): Promise<Schema> {
    const schema = await this.requireSchema(spaceId, schemaId);
    const usage = await this.schemaRepository.findUsage(spaceId, schema.name);
    if (isSchemaInUse(usage)) throw new ConflictException(inUseMessage(schema.name, usage));
    return schema;
  }

  /** The schema as written (404 when it went meanwhile). */
  private async findSchema(spaceId: string, schemaId: string): Promise<Schema> {
    return found(await this.schemaRepository.findOne(spaceId, schemaId));
  }

  /** Every schema of the space by name, with its type. */
  private async types(spaceId: string): Promise<Map<string, SchemaType>> {
    return new Map((await this.schemaRepository.findAll(spaceId)).map(it => [it.name, it.type as SchemaType]));
  }
}
