import { type SchemaExport, type SchemaField, SchemaType } from '@localess/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';

import { newUuid } from '../../infra/database/id.js';
import { schemas } from '../../infra/database/schema.js';
import type { Transaction } from '../../infra/database/transaction.js';
import { type SchemaPushPlan, schemaReferences } from '../utils/schema.utils.js';

/*
 * The write of a schema push (the CLI's): its plan applied in the caller's transaction, which bumps the content `cv` and
 * publishes the events.
 */

/** Columns written for a pushed schema; absent fields are cleared, like `FieldValue.delete()` did. */
function schemaColumns(schema: SchemaExport) {
  const base = {
    type: schema.type,
    displayName: schema.displayName || null,
    description: schema.description || null,
    labels: schema.labels || null,
    deprecated: schema.deprecated ?? false,
    deprecatedDescription: schema.deprecatedDescription || null,
  };
  return schema.type === SchemaType.ENUM
    ? { ...base, previewField: null, fields: null, values: schema.values ?? null }
    : { ...base, previewField: schema.previewField || null, fields: schema.fields ?? null, values: null };
}

/** Writes a `planSchemaPush` result, its creates and updates (the CLI's schema push). */
export async function applySchemaPushPlan(tx: Transaction, spaceId: string, plan: SchemaPushPlan): Promise<void> {
  if (plan.creates.length) {
    // Exports carry the name as `id`.
    await tx.insert(schemas).values(plan.creates.map(schema => ({ id: newUuid(), spaceId, name: schema.id, ...schemaColumns(schema) })));
  }
  for (const schema of plan.updates) {
    await tx
      .update(schemas)
      .set({ ...schemaColumns(schema) })
      .where(and(eq(schemas.spaceId, spaceId), eq(schemas.name, schema.id)));
  }
}

/**
 * One schema write of the space at a time: another create, rename, update or push waits for the commit, so each is checked
 * against the schemas as the one before leaves them, their names (`schemaNames`) and what the documents lose
 * (`findLosses`) alike. Taken before any row lock, so that two writes never wait on each other.
 */
export async function lockSchemas(tx: Transaction, spaceId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('schemas'), hashtext(${spaceId}))`);
}

/**
 * The names of the space's schemas, read under `lockSchemas` to check a new one against. No unique index can do it: a
 * space may hold names that clash, stored before 5.0.0 or imported from Firebase.
 */
export async function schemaNames(tx: Transaction, spaceId: string): Promise<string[]> {
  return (await tx.select({ name: schemas.name }).from(schemas).where(eq(schemas.spaceId, spaceId))).map(it => it.name);
}

/**
 * Locks (shared, until the commit) the schemas that the fields of `written` refer to, other than the written schemas
 * themselves, and answers the names among them that are missing or of another type than the field needs: renamed,
 * deleted or never there since the caller checked. A rename or delete of a locked schema waits for the commit and
 * then sees the reference.
 */
export async function lockSchemaReferences(
  tx: Transaction,
  spaceId: string,
  written: { name: string; fields?: SchemaField[] | null }[],
): Promise<string[]> {
  const own = new Set(written.map(it => it.name));
  const wanted = new Map<string, SchemaType>();
  for (const schema of written) {
    for (const [name, type] of schemaReferences(schema.fields ?? [])) if (!own.has(name)) wanted.set(name, type);
  }
  if (!wanted.size) return [];
  const found = await tx
    .select({ name: schemas.name, type: schemas.type })
    .from(schemas)
    .where(and(eq(schemas.spaceId, spaceId), inArray(schemas.name, [...wanted.keys()])))
    .for('share');
  const types = new Map(found.map(it => [it.name, it.type]));
  return [...wanted].filter(([name, type]) => types.get(name) !== type).map(([name]) => name);
}
