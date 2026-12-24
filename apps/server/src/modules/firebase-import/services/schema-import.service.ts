import { isReservedSchemaName, type SchemaField, SchemaFieldKind, SchemaType, schemaTypeName, schemaTypeNameClash } from '@localess/shared';
import { schemaFieldSchema, zSchemaEnumValue, zSchemaLabel } from '@localess/shared/zod';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';

import { newUuid } from '../../../infra/database/id.js';
import { legacySchemaKinds } from '../../../shared/utils/legacy-kinds.js';
import { fieldReferenceProblems, previewFieldProblem } from '../../../shared/utils/schema.utils.js';
import { SchemaImportRepository } from '../repositories/schema-import.repository.js';
import type { FirebaseDoc } from '../utils/firebase-client.js';
import { str, strings, timestamps, typeOf } from '../utils/firebase-docs.js';
import type { ImportStage } from '../utils/firebase-import.utils.js';

/**
 * Each item of a list that `schema` accepts, as parsed (keys it does not have dropped); the others are left out, with
 * a warning naming them by `name` or, without one, by position (from 1).
 */
function validItems<T>(list: unknown, schema: z.ZodType<T>, what: string, warn: (warning: string) => void): T[] | null {
  if (!Array.isArray(list)) return null;
  return list.flatMap((item, index) => {
    const parsed = schema.safeParse(item);
    if (parsed.success) return [parsed.data];
    const name = (item as { name?: unknown } | null)?.name;
    warn(`${what} ${typeof name === 'string' && name ? `'${name}'` : index + 1} is not valid, dropped`);
    return [];
  });
}

/**
 * A ROOT/NODE schema's fields and preview made to keep the rules across fields, saying what changed: a field name
 * defined again drops the later field, a block that is not a NODE leaves `schemas`, an option field whose `source` is
 * not an ENUM is dropped (it can not work), and a preview that is not one of the fields left, of a previewable kind,
 * is cleared.
 */
function keepFieldRules(
  previewField: string | undefined,
  fields: SchemaField[] | null,
  types: ReadonlyMap<string, SchemaType>,
  warn: (warning: string) => void,
): { previewField: string | null; fields: SchemaField[] | null } {
  let kept = fields;
  if (kept) {
    const seen = new Set<string>();
    const warned = new Set<string>();
    kept = kept.filter(field => {
      if (!seen.has(field.name)) return seen.add(field.name);
      if (!warned.has(field.name)) warn(`field '${field.name}' is defined more than once, the later one dropped`);
      warned.add(field.name);
      return false;
    });
    kept = kept.flatMap(field => {
      const problems = fieldReferenceProblems(field, types);
      if (!problems.length) return [field];
      if (field.kind === SchemaFieldKind.OPTION || field.kind === SchemaFieldKind.OPTIONS) {
        warn(`${problems[0].problem}, dropped`);
        return [];
      }
      if (field.kind !== SchemaFieldKind.SCHEMA && field.kind !== SchemaFieldKind.SCHEMAS) return [field];
      for (const it of problems) warn(`${it.problem}, removed`);
      const bad = new Set(problems.map(it => it.target));
      return [{ ...field, schemas: field.schemas?.filter(it => !bad.has(it)) }];
    });
  }
  const preview = previewFieldProblem(previewField, kept ?? []);
  if (preview) warn(`${preview}, cleared`);
  return { previewField: preview ? null : (previewField ?? null), fields: kept };
}

const isOptionKind = (kind: unknown) => kind === SchemaFieldKind.OPTION || kind === SchemaFieldKind.OPTIONS;

/** A schema name not in `taken` (letters, digits, `-`, `_`, `.`; at most 50 characters), recorded in it. */
function freeName(base: string, taken: Set<string>): string {
  const clean = base.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 50);
  let name = clean;
  for (let n = 2; taken.has(name); n++) name = `${clean.slice(0, 50 - String(n).length)}${n}`;
  taken.add(name);
  return name;
}

/**
 * Option fields that held their own values (`source: 'self'` with `options`, which this install does not have) get
 * them from an ENUM schema made for each, `<schema><Field>`, so the field and the values contents hold keep working.
 * The ENUM schema docs are answered; `docs` are changed in place to take their options from them.
 */
function inlineOptionsToEnums(docs: FirebaseDoc[], warn: (warning: string) => void): FirebaseDoc[] {
  const taken = new Set(docs.map(doc => doc.id));
  const enums: FirebaseDoc[] = [];
  for (const doc of docs) {
    if (doc['type'] === SchemaType.ENUM || !Array.isArray(doc['fields'])) continue;
    doc['fields'] = doc['fields'].map((field: unknown) => {
      if (typeof field !== 'object' || field === null) return field;
      const { options, ...rest } = field as Record<string, unknown>;
      if (!isOptionKind(rest['kind']) || !Array.isArray(options) || (rest['source'] !== 'self' && rest['source'] !== undefined))
        return field;
      const fieldName = typeof rest['name'] === 'string' ? rest['name'] : '';
      const name = freeName(`${doc.id}${fieldName.charAt(0).toUpperCase()}${fieldName.slice(1)}`, taken);
      const label = (value: unknown, fallback: string) => (typeof value === 'string' && value ? value : fallback);
      enums.push({
        id: name,
        type: SchemaType.ENUM,
        displayName: `${label(doc['displayName'], doc.id)} ${label(rest['displayName'], fieldName)}`.slice(0, 50),
        description: `Options of the field '${fieldName}' of '${doc.id}', which held them itself in Firebase.`,
        values: options,
        createdAt: doc['createdAt'],
        updatedAt: doc['updatedAt'],
      });
      warn(`${doc.id}: field '${fieldName}' held its own options, now taken from the enum schema '${name}'`);
      return { ...rest, source: name };
    });
  }
  return enums;
}

const isAssetKind = (kind: unknown) => kind === SchemaFieldKind.ASSET || kind === SchemaFieldKind.ASSETS;

/**
 * Asset fields that name their file type in a `fileTypes` list, which this install does not have, get the first of it
 * as `fileType` (unless they have a `fileType`), the one file type the picker offers, with a warning when the list
 * named more. `docs` are changed in place.
 */
function fileTypesToFileType(docs: FirebaseDoc[], warn: (warning: string) => void): void {
  for (const doc of docs) {
    if (!Array.isArray(doc['fields'])) continue;
    doc['fields'] = doc['fields'].map((field: unknown) => {
      if (typeof field !== 'object' || field === null) return field;
      const { fileTypes, ...rest } = field as Record<string, unknown>;
      if (!isAssetKind(rest['kind']) || !Array.isArray(fileTypes) || !fileTypes.length || rest['fileType'] !== undefined) return field;
      const listed: unknown[] = fileTypes;
      if (listed.length > 1)
        warn(`${doc.id}: field '${String(rest['name'])}' accepted ${listed.join(', ')}, now ${String(listed[0])} only`);
      return { ...rest, fileType: listed[0] };
    });
  }
}

/**
 * Names a schema can keep but should not: one whose type name (`schemaTypeName`) another schema takes (`hero-banner`
 * and `HeroBanner`; `herobanner` differs only in case), or is reserved (`localess-hero`). Types and components can not
 * tell them apart; renaming is left to the space, in Schemas.
 */
function warnTypeNames(names: string[], warn: (warning: string) => void): void {
  const seen: string[] = [];
  for (const name of [...names].sort()) {
    const other = schemaTypeNameClash(name, seen);
    if (other) {
      const [first, second] = [schemaTypeName(other), schemaTypeName(name)];
      const clash = first === second ? `one type name, ${first}` : `type names that differ only in case, ${first} and ${second}`;
      warn(`'${other}' and '${name}' take ${clash}: rename one in Schemas`);
    } else if (isReservedSchemaName(name)) warn(`'${name}' takes the reserved type name ${schemaTypeName(name)}: rename it in Schemas`);
    seen.push(name);
  }
}

/**
 * The enum values the app takes (`zSchemaEnumValue`), names trimmed: an invalid one, or one whose `value` an earlier
 * one has, is dropped with a warning.
 */
function enumValues(list: unknown, warn: (warning: string) => void): z.infer<typeof zSchemaEnumValue>[] | null {
  const trimmed = Array.isArray(list)
    ? list.map((it: unknown) => {
        const name = (it as { name?: unknown } | null)?.name;
        return typeof name === 'string' ? { ...(it as object), name: name.trim() } : it;
      })
    : list;
  const values = validItems(trimmed, zSchemaEnumValue, 'enum value', warn);
  const seen = new Set<string>();
  return (
    values?.filter(it => {
      if (!seen.has(it.value)) {
        seen.add(it.value);
        return true;
      }
      warn(`enum value '${it.name}' repeats the value '${it.value}', dropped`);
      return false;
    }) ?? null
  );
}

/** `value` cut to `max` characters, with a warning when it was longer (the app's limits, `zSchemaDisplayName`). */
function clipped(value: string | null, name: string, max: number, warn: (warning: string) => void): string | null {
  if (value === null || value.length <= max) return value;
  warn(`${name} cut to ${max} characters`);
  return value.slice(0, max);
}

/** The labels the app takes (`zSchemaLabel`); each other one is dropped with a warning. */
function validLabels(labels: string[] | null, warn: (warning: string) => void): string[] | null {
  if (labels === null) return null;
  const kept = labels.filter(label => zSchemaLabel.safeParse(label).success);
  for (const label of labels) if (!kept.includes(label)) warn(`label '${label}' dropped: labels are 2-50 characters without spaces`);
  return kept;
}

/**
 * Stage 7: the schemas (names are the references contents use). Fields and enum values are checked as the app checks
 * them; an invalid one is dropped with a warning, and a schema keeps only what its type has. Option fields with their
 * own values get an ENUM schema of their own (`inlineOptionsToEnums`), and asset fields their `fileTypes` as
 * `fileType` (`fileTypesToFileType`).
 */
@Injectable()
export class SchemaImportService {
  constructor(private readonly schemaImportRepository: SchemaImportRepository) {}

  /** Answers the count. */
  async import(stage: ImportStage): Promise<number> {
    // Firebase spelled types and field kinds in upper case (`ROOT`, `RICH_TEXT`).
    const sourceDocs = (await stage.client.list(stage.sourceSpaceId, 'schemas')).map(legacySchemaKinds);
    fileTypesToFileType(sourceDocs, warning => stage.warn(warning));
    const schemaDocs = [...sourceDocs, ...inlineOptionsToEnums(sourceDocs, warning => stage.warn(warning))];
    if (schemaDocs.length) {
      const rows = schemaDocs.map(doc => {
        const type = typeOf(SchemaType, SchemaType.ROOT, doc, warning => stage.warn(warning));
        const warn = (warning: string) => stage.warn(`${doc.id}: ${warning}`);
        const component = type !== SchemaType.ENUM;
        return {
          id: newUuid(timestamps(doc).createdAt),
          spaceId: stage.spaceId,
          name: doc.id,
          type,
          displayName: clipped(str(doc['displayName']), 'displayName', 50, warn),
          description: clipped(str(doc['description']), 'description', 250, warn),
          labels: validLabels(strings(doc['labels']), warn),
          previewField: component ? str(doc['previewField']) : null,
          fields: component ? validItems(doc['fields'], schemaFieldSchema, 'field', warn) : null,
          values: component ? null : enumValues(doc['values'], warn),
          ...timestamps(doc),
        };
      });
      // References are checked once every schema of the space is known.
      const types = new Map(rows.map(it => [it.name, it.type]));
      for (const row of rows) {
        if (row.type === SchemaType.ENUM) continue;
        Object.assign(
          row,
          keepFieldRules(row.previewField ?? undefined, row.fields, types, warning => stage.warn(`${row.name}: ${warning}`)),
        );
      }
      warnTypeNames(
        rows.map(it => it.name),
        warning => stage.warn(warning),
      );
      await this.schemaImportRepository.insertMany(rows);
    }
    return schemaDocs.length;
  }
}
