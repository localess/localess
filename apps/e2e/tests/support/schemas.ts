import type { AppApi } from './app-api';

/** What a schema, a field and an enum's value have in common: they can be on their way out. */
export interface DeprecatableDto {
  deprecated?: boolean;
  deprecatedDescription?: string;
}

export interface SchemaValueDto extends DeprecatableDto {
  name: string;
  value: string;
}

export interface SchemaFieldDto extends DeprecatableDto {
  name: string;
  kind: string;
  displayName?: string;
  required?: boolean;
  translatable?: boolean;
  description?: string;
  source?: string;
  schemas?: string[];
}

export interface SchemaDto extends DeprecatableDto {
  id: string;
  name: string;
  type: 'root' | 'node' | 'enum';
  displayName?: string;
  description?: string;
  labels?: string[];
  previewField?: string;
  fields?: SchemaFieldDto[];
  values?: SchemaValueDto[];
}

export function schemasOf(api: AppApi, spaceId: string): Promise<SchemaDto[]> {
  return api.get(`/api/app/spaces/${spaceId}/schemas`);
}

export async function schemaNamed(api: AppApi, spaceId: string, name: string): Promise<SchemaDto | undefined> {
  return (await schemasOf(api, spaceId)).find(it => it.name === name);
}

/** An Enum schema with these values (`name` is shown, `value` is stored). */
export async function createEnum(
  api: AppApi,
  spaceId: string,
  name: string,
  values: SchemaValueDto[],
): Promise<{ id: string; name: string }> {
  const schema = await api.createSchema(spaceId, { name, type: 'enum' });
  await api.send('put', `/api/app/spaces/${spaceId}/schemas/${schema.id}`, { values });
  return schema;
}

/** Saves a schema's fields or an enum's values, accepting whatever documents lose by it (the editor asks first). */
export async function saveSchemaAnyway(
  api: AppApi,
  spaceId: string,
  schemaId: string,
  change: Pick<SchemaDto, 'fields' | 'values'>,
): Promise<void> {
  const url = `/api/app/spaces/${spaceId}/schemas/${schemaId}`;
  const acceptedLosses = await api.send('post', `${url}/losses`, change);
  await api.send('put', url, { ...change, acceptedLosses });
}
