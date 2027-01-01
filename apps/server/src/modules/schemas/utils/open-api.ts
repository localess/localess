import {
  type Deprecatable,
  entryLimits,
  isFieldRequired,
  Schema,
  type SchemaEnumValue,
  SchemaField,
  type SchemaFieldDateLimits,
  SchemaFieldKind,
  type SchemaListField,
  SchemaType,
  schemaTypeName,
} from '@localess/shared';
import { OpenAPIObject, ReferenceObject, SchemaObject } from 'openapi3-ts/oas30';

import { SERVER_VERSION } from '../../../infra/build-info.js';

/** The ids of the examples, UUIDv7 as every id of a space, a document and an asset. */
const EXAMPLE_IDS = {
  space: '0193a5a0-1f3c-7a52-8d6e-4c7b9a2e5f10',
  asset: '0193a5b2-7c1e-7d4a-9f3e-2b8c6d1e4f5a',
  document: '0193a5b6-0d47-7c18-b2a9-6e3f8c5d7a21',
  options: '0193a5b8-5e92-7f36-a1c4-9d2b7e8f3c64',
  translations: '0193a5bb-a3d8-7b0f-8e57-1c6a4f9d2b83',
  overview: '0193a5bd-e61b-7e29-9c70-5a8d3b1f6e47',
};

/**
 * Generate Open API
 * @param {Map<string, Schema>} schemasById
 * @return {OpenAPIObject} OpenApiSchema
 */
export function generateOpenApi(schemasById: Map<string, Schema>): OpenAPIObject {
  const schemasDefinition: Record<string, SchemaObject | ReferenceObject> = {
    LocalessTranslations: {
      description: 'Key-Value Object. Where Key is Translation ID and Value is Translated Content',
      type: 'object',
      additionalProperties: {
        type: 'string',
        description: 'Translation Content',
        example: 'Email',
      },
      example: {
        'login.form.email': 'Email',
        'login.form.password': 'Password',
        'login.form.login': 'Login',
        'login.form.cancel': 'Cancel',
      },
    },
    LocalessAssetMetadata: {
      type: 'object',
      description: 'Resolved Asset metadata returned when resolveAsset=true.',
      required: ['id', 'name', 'extension', 'type', 'size'],
      properties: {
        id: {
          type: 'string',
          format: 'uuid',
          description: 'Unique identifier for the Asset.',
          example: EXAMPLE_IDS.asset,
        },
        name: {
          type: 'string',
          description: 'Name of the Asset.',
          example: 'hero-image',
        },
        extension: {
          type: 'string',
          description: 'File extension of the Asset.',
          example: '.jpg',
        },
        type: {
          type: 'string',
          description: 'MIME type of the Asset.',
          example: 'image/jpeg',
        },
        alt: {
          type: 'string',
          description: 'Alternative text for the Asset.',
          example: 'A hero image',
        },
        width: {
          type: 'integer',
          description: 'Rendered width in pixels, with EXIF orientation already applied.',
          example: 1600,
        },
        height: {
          type: 'integer',
          description: 'Rendered height in pixels, with EXIF orientation already applied.',
          example: 1200,
        },
        size: {
          type: 'integer',
          description: 'File size in bytes.',
          example: 284718,
        },
        duration: {
          type: 'integer',
          description: 'Playback length in whole seconds, for video and animated images.',
          example: 65,
        },
      },
      example: {
        id: EXAMPLE_IDS.asset,
        name: 'hero-image',
        extension: '.jpg',
        type: 'image/jpeg',
        alt: 'A hero image',
        width: 1600,
        height: 1200,
        size: 284718,
      },
    },
    LocalessContentAsset: {
      type: 'object',
      description: 'Content Asset define reference to a Asset.',
      required: ['kind', 'uri'],
      properties: {
        kind: {
          type: 'string',
          description: 'Define the type of Asset',
          enum: ['asset'],
        },
        uri: {
          type: 'string',
          description: 'The id of the asset, a key of `assets`.',
          example: EXAMPLE_IDS.asset,
        },
      },
      example: {
        kind: 'asset',
        uri: EXAMPLE_IDS.asset,
      },
    },
    LocalessContentLink: {
      type: 'object',
      description: 'Content Link define reference to a Link.',
      required: ['kind', 'type', 'target', 'uri'],
      properties: {
        kind: {
          type: 'string',
          description: 'Define the type of Link',
          enum: ['link'],
        },
        type: {
          type: 'string',
          description: 'Define the type of Link. URL for external links and Content for internal links.',
          enum: ['url', 'content'],
        },
        target: {
          type: 'string',
          description: 'Define the target of the link. _blank for new tab and _self for same tab.',
          enum: ['_blank', '_self'],
        },
        uri: {
          type: 'string',
          example: EXAMPLE_IDS.document,
          description: 'If type is content, the id of the content. Otherwise the URL, absolute or relative to the site.',
        },
      },
      example: {
        kind: 'link',
        type: 'content',
        target: '_self',
        uri: EXAMPLE_IDS.document,
      },
    },
    LocalessContentReference: {
      type: 'object',
      description: 'Content Reference define reference to a Content.',
      required: ['kind', 'uri'],
      properties: {
        kind: {
          type: 'string',
          description: 'Define the type of REFERENCE',
          enum: ['reference'],
        },
        uri: {
          type: 'string',
          description: 'The id of the document, a key of `references`.',
          example: EXAMPLE_IDS.document,
        },
      },
      example: {
        kind: 'reference',
        uri: EXAMPLE_IDS.document,
      },
    },
    LocalessContentRichText: {
      type: 'object',
      description:
        'A rich text value as the editor stores it (TipTap JSON): a `doc` node whose `content` holds the block nodes, ' +
        'down to `text`, `image` and `hardBreak` nodes. A key without a value may be left out or null.',
      required: ['type'],
      properties: {
        type: {
          type: 'string',
          description:
            'The node: `doc` for the value itself, then `paragraph`, `heading`, `bulletList`, `orderedList`, `listItem`, ' +
            '`codeBlock`, `blockquote`, `horizontalRule`, `table`, `tableRow`, `tableHeader`, `tableCell`, `image`, ' +
            '`hardBreak` or `text`. Skip one you do not know: a later version may add nodes.',
          example: 'paragraph',
        },
        content: {
          type: 'array',
          description: 'The child nodes.',
          items: {
            $ref: '#/components/schemas/LocalessContentRichText',
          },
        },
        text: {
          type: 'string',
          description: 'The text of a `text` node.',
        },
        marks: {
          type: 'array',
          description: 'The formatting of a `text`, `image` or `hardBreak` node, the outermost first.',
          items: {
            $ref: '#/components/schemas/LocalessContentRichTextMark',
          },
        },
        attrs: {
          type: 'object',
          description: 'The attributes of the node, by its type. There may be others than those listed.',
          additionalProperties: true,
          properties: {
            level: { type: 'integer', minimum: 1, maximum: 6, description: 'Of a `heading`.' },
            start: { type: 'integer', description: 'The first number of an `orderedList`.' },
            language: { type: 'string', nullable: true, description: 'Of a `codeBlock`.' },
            asset: {
              description: 'The asset an `image` shows, when it was picked from the asset library. Such an image has no `src`.',
              allOf: [{ $ref: '#/components/schemas/LocalessContentAsset' }],
            },
            src: { type: 'string', nullable: true, description: 'The address of an `image` that is not an asset of the space.' },
            alt: { type: 'string', nullable: true, description: 'The alternative text of an `image`.' },
            title: { type: 'string', nullable: true, description: 'The title of an `image`.' },
            align: {
              type: 'string',
              nullable: true,
              description: 'The alignment of a `tableHeader` or `tableCell`: `left`, `center` or `right`.',
            },
            colspan: { type: 'integer', description: 'The columns a `tableHeader` or `tableCell` takes.' },
            rowspan: { type: 'integer', description: 'The rows a `tableHeader` or `tableCell` takes.' },
          },
        },
      },
      example: {
        type: 'doc',
        content: [
          { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Shipping' }] },
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'Free over ' },
              { type: 'text', text: '50 EUR', marks: [{ type: 'bold' }] },
              { type: 'text', text: '. ' },
              { type: 'text', text: 'Details', marks: [{ type: 'link', attrs: { href: '/shipping', target: '_self' } }] },
            ],
          },
          {
            type: 'paragraph',
            content: [{ type: 'image', attrs: { asset: { kind: 'asset', uri: EXAMPLE_IDS.asset }, alt: 'A parcel' } }],
          },
        ],
      },
    },
    LocalessContentRichTextMark: {
      type: 'object',
      description: 'The formatting of a rich text node, such as bold or a link.',
      required: ['type'],
      properties: {
        type: {
          type: 'string',
          description: 'The mark: `bold`, `italic`, `strike`, `underline`, `code` or `link`. Ignore one you do not know.',
          example: 'link',
        },
        attrs: {
          type: 'object',
          description: 'The attributes of the mark, which only a `link` has. There may be others than those listed.',
          additionalProperties: true,
          properties: {
            href: { type: 'string', nullable: true, description: 'As the author wrote it: check it before you render the link.' },
            target: { type: 'string', nullable: true, description: 'Where the link opens, such as `_blank`.' },
            rel: { type: 'string', nullable: true },
            class: { type: 'string', nullable: true },
          },
        },
      },
      example: { type: 'link', attrs: { href: '/shipping', target: '_self' } },
    },
    LocalessContent: {
      allOf: [
        { $ref: '#/components/schemas/LocalessContentMetadata' },
        {
          type: 'object',
          description: 'Content define shared object for all possible Content Types.',
          required: ['kind', 'locale'],
          properties: {
            kind: {
              type: 'string',
              description: 'Always a document: a folder has no content to serve, and answers 404.',
              enum: ['document'],
              example: 'document',
            },
            locale: {
              type: 'string',
              description:
                'Locale this content was served at. This is the locale actually resolved, which may differ from the ' +
                'one requested: when the requested locale does not exist in the space, the API falls back to the ' +
                'defaultLocale configured on the space.',
              example: 'en',
            },
            data: {
              $ref: '#/components/schemas/LocalessContentData',
            },
          },
        },
        {
          type: 'object',
          description: 'All assets used in the content.',
          properties: {
            assets: {
              $ref: '#/components/schemas/LocalessAssets',
            },
          },
        },
        {
          type: 'object',
          description: 'All links used in the content.',
          properties: {
            links: {
              $ref: '#/components/schemas/LocalessLinks',
            },
          },
        },
        {
          type: 'object',
          description: 'All references used in the content.',
          properties: {
            references: {
              $ref: '#/components/schemas/LocalessReferences',
            },
          },
        },
      ],
      example: {
        id: EXAMPLE_IDS.document,
        kind: 'document',
        name: 'Privacy Policy',
        locale: 'en',
        slug: 'privacy-policy',
        parentSlug: 'legal',
        fullSlug: 'legal/privacy-policy',
        createdAt: '2023-08-23T21:08:17.551Z',
        updatedAt: '2024-01-23T14:10:37.852Z',
        publishedAt: '2023-08-23T21:09:15.191Z',
        data: {
          _id: 'a8ca3ed3-6613-4fb6-ae4e-5b846eb5775c',
          _schema: 'docArticle',
        },
      },
    },
    LocalessContentMetadata: {
      type: 'object',
      description: 'Content Metadata define short information about a Content for navigation reason.',
      required: ['id', 'kind', 'name', 'slug', 'parentSlug', 'fullSlug', 'createdAt', 'updatedAt'],
      properties: {
        id: {
          type: 'string',
          format: 'uuid',
          description: 'Unique identifier for the object.',
          example: EXAMPLE_IDS.document,
        },
        kind: {
          type: 'string',
          description: 'Whether the content is a folder or a document.',
          enum: ['folder', 'document'],
          example: 'document',
        },
        name: {
          type: 'string',
          description: 'Name of the Content',
          example: 'Privacy Policy',
        },
        slug: {
          type: 'string',
          description: 'SLUG of the Content',
          example: 'privacy-policy',
        },
        parentSlug: {
          type: 'string',
          description: 'Parent SLUG of the Content',
          example: 'legal',
        },
        fullSlug: {
          type: 'string',
          description: 'Combination of SLUG and Parent SLUG of the Content',
          example: 'legal/privacy-policy',
        },
        createdAt: {
          type: 'string',
          format: 'date-time',
          description: 'Date and Time at which the Content was created.',
          example: '2023-08-23T21:08:17.551Z',
        },
        updatedAt: {
          type: 'string',
          format: 'date-time',
          description: 'Date and Time at which the Content was updated.',
          example: '2024-01-23T14:10:37.852Z',
        },
        publishedAt: {
          type: 'string',
          format: 'date-time',
          description: 'Date and Time at which the Content was published.',
          example: '2023-08-23T21:09:15.191Z',
        },
      },
      example: {
        id: EXAMPLE_IDS.document,
        kind: 'document',
        name: 'Privacy Policy',
        slug: 'privacy-policy',
        parentSlug: 'legal',
        fullSlug: 'legal/privacy-policy',
        createdAt: '2023-08-23T21:08:17.551Z',
        updatedAt: '2024-01-23T14:10:37.852Z',
        publishedAt: '2023-08-23T21:09:15.191Z',
      },
    },
    LocalessLinks: {
      description: 'Key-Value Object. Where Key is Unique identifier for the Content object and Value is Content Metadata.',
      type: 'object',
      additionalProperties: {
        $ref: '#/components/schemas/LocalessContentMetadata',
      },
      example: {
        [EXAMPLE_IDS.options]: {
          id: EXAMPLE_IDS.options,
          kind: 'document',
          name: 'Options',
          slug: 'options',
          fullSlug: 'docs/schemas/options',
          parentSlug: 'docs/schemas',
          createdAt: '2024-05-01T09:56:00.923Z',
          updatedAt: '2024-05-01T09:57:06.445Z',
          publishedAt: '2024-05-01T13:03:31.672Z',
        },
        [EXAMPLE_IDS.translations]: {
          id: EXAMPLE_IDS.translations,
          kind: 'document',
          name: 'Translations',
          slug: 'translations',
          fullSlug: 'docs/api/translations',
          parentSlug: 'docs/api',
          createdAt: '2024-05-04T14:03:54.100Z',
          updatedAt: '2024-05-07T14:03:57.457Z',
          publishedAt: '2024-05-07T11:05:46.094Z',
        },
        [EXAMPLE_IDS.overview]: {
          id: EXAMPLE_IDS.overview,
          kind: 'document',
          name: 'Overview',
          slug: 'overview',
          fullSlug: 'docs/content/overview',
          parentSlug: 'docs/content',
          createdAt: '2024-04-30T20:57:41.827Z',
          updatedAt: '2024-04-30T21:31:47.344Z',
          publishedAt: '2024-05-01T13:02:41.814Z',
        },
      },
    },
    LocalessAssets: {
      description: 'Key-Value Object. Where Key is Unique identifier for the Asset object and Value is Asset Metadata.',
      type: 'object',
      additionalProperties: {
        $ref: '#/components/schemas/LocalessAssetMetadata',
      },
      example: {
        [EXAMPLE_IDS.asset]: {
          id: EXAMPLE_IDS.asset,
          name: 'hero-image',
          extension: '.jpg',
          type: 'image/jpeg',
          alt: 'A hero image',
          width: 1600,
          height: 1200,
          size: 284718,
        },
      },
    },
    LocalessReferences: {
      description:
        'Key-Value Object. Where Key is Unique identifier for the Content object and Value is the referenced ' +
        'document. Reference resolution is one level deep, and each value has its own assets/links/references id ' +
        'arrays stripped before it is returned, so those three fields are always absent here. Follow a further ' +
        'reference via the uri on a reference field value inside data.',
      type: 'object',
      additionalProperties: {
        $ref: '#/components/schemas/LocalessContent',
      },
      example: {
        [EXAMPLE_IDS.options]: {
          id: EXAMPLE_IDS.options,
          kind: 'document',
          name: 'Options',
          locale: 'en',
          slug: 'options',
          fullSlug: 'docs/schemas/options',
          parentSlug: 'docs/schemas',
          createdAt: '2024-05-01T09:56:00.923Z',
          updatedAt: '2024-05-01T09:57:06.445Z',
          publishedAt: '2024-05-01T13:03:31.672Z',
          data: { _id: 'a8ca3ed3-6613-4fb6-ae4e-5b846eb5775c', _schema: 'docArticle' },
        },
        [EXAMPLE_IDS.translations]: {
          id: EXAMPLE_IDS.translations,
          kind: 'document',
          name: 'Translations',
          locale: 'en',
          slug: 'translations',
          fullSlug: 'docs/api/translations',
          parentSlug: 'docs/api',
          createdAt: '2024-05-04T14:03:54.100Z',
          updatedAt: '2024-05-07T14:03:57.457Z',
          publishedAt: '2024-05-07T11:05:46.094Z',
          data: { _id: 'a8ca3ed3-6613-4fb6-ae4e-5b846eb5775c', _schema: 'docArticle' },
        },
        [EXAMPLE_IDS.overview]: {
          id: EXAMPLE_IDS.overview,
          kind: 'document',
          name: 'Overview',
          locale: 'en',
          slug: 'overview',
          fullSlug: 'docs/content/overview',
          parentSlug: 'docs/content',
          createdAt: '2024-04-30T20:57:41.827Z',
          updatedAt: '2024-04-30T21:31:47.344Z',
          publishedAt: '2024-05-01T13:02:41.814Z',
          data: { _id: 'a8ca3ed3-6613-4fb6-ae4e-5b846eb5775c', _schema: 'docArticle' },
        },
      },
    },
  };
  const nameOf = componentNames([...schemasById.keys()], [...Object.keys(schemasDefinition), 'LocalessContentData']);
  const rootSchemas = [...schemasById].filter(([, item]) => item.type === SchemaType.ROOT).map(([id]) => id);
  schemasDefinition['LocalessContentData'] = {
    description: 'LocalessContentData defined Object to connect all possible root Schemas.',
    ...oneOfSchemas(rootSchemas, nameOf),
  };

  for (const [id, item] of schemasById.entries()) {
    const [name, schema] = schemaToOpenApiSchemaDefinition(id, item, nameOf, schemasById);
    schemasDefinition[name] = schema;
  }

  const openApi: OpenAPIObject = {
    openapi: '3.0.3',
    info: {
      title: 'Localess Open API Specification',
      version: SERVER_VERSION,
      description: 'Fetch data from Localess via REST API',
      contact: {
        name: 'Lessify Team',
        email: 'info@lessify.io',
        url: 'https://github.com/Lessify',
      },
      license: {
        name: 'MIT License',
        url: 'https://github.com/localess/localess/blob/main/LICENSE',
      },
    },
    externalDocs: {
      url: 'https://localess.app/docs/openapi',
      description: 'Localess Documentation',
    },
    paths: {
      '/api/cdn/v1/spaces/{spaceId}/translations/{locale}': {
        get: {
          tags: ['Translations'],
          summary: 'Get Translations',
          description:
            'The endpoint allows you to retrieve all translations by locale. ' +
            'In case Locale is not present in the Localess, it will return the default locale translations. ' +
            'In case cache version is not present, it will redirect to the latest version.',
          operationId: 'getTranslationsByLocale',
          parameters: [
            {
              name: 'spaceId',
              in: 'path',
              description: 'Unique identifier for the Space object.',
              required: true,
              schema: {
                type: 'string',
                example: EXAMPLE_IDS.space,
              },
            },
            {
              name: 'locale',
              in: 'path',
              description: 'Locale unique identifier (ISO 639-1).',
              required: true,
              schema: {
                type: 'string',
                example: 'en',
              },
            },
            {
              name: 'cv',
              in: 'query',
              description: 'Cache version.',
              required: false,
              schema: {
                type: 'string',
                example: '1706217382028',
              },
            },
            {
              name: 'version',
              in: 'query',
              description: 'Translation version: `published` (the default) or `draft` (needs a preview token).',
              required: false,
              schema: {
                type: 'string',
                enum: ['published', 'draft'],
                example: 'draft',
              },
            },
            {
              name: 'token',
              in: 'query',
              description:
                'A public or preview API token (`pub_…` or `prv_…`, Space Settings → Tokens). Drafts (`version=draft`) need a preview token.',
              required: true,
              schema: {
                type: 'string',
                example: 'pub_P55XxPv0j5hoGQXZx47s3CANlVicUoa11sqaVd',
              },
            },
          ],
          responses: {
            '200': {
              description: 'Return the Translations Object if the request succeeded.',
              content: {
                'application/json': {
                  schema: {
                    $ref: '#/components/schemas/LocalessTranslations',
                  },
                },
              },
            },
          },
          security: [
            {
              apikey: [],
            },
          ],
        },
      },
      '/api/cdn/v1/spaces/{spaceId}/links': {
        get: {
          tags: ['Contents'],
          summary: 'Get Links',
          description:
            'The endpoint allows you to retrieve all Content summary metadata mainly used to recreate content tree. ' +
            'In case cache version is not present, it will redirect to the latest version.',
          operationId: 'getContentLinks',
          parameters: [
            {
              name: 'spaceId',
              in: 'path',
              description: 'Unique identifier for the Space object.',
              required: true,
              schema: {
                type: 'string',
                example: EXAMPLE_IDS.space,
              },
            },
            {
              name: 'kind',
              in: 'query',
              description: 'Content Kind. `folder` or `document`. If not provided, it will return all; any other value answers 400.',
              required: false,
              schema: {
                type: 'string',
                enum: ['folder', 'document'],
                example: 'document',
              },
            },
            {
              name: 'parentSlug',
              in: 'query',
              description: 'Content parent slug.',
              required: false,
              schema: {
                type: 'string',
                example: 'legal/policy',
              },
            },
            {
              name: 'excludeChildren',
              in: 'query',
              description:
                'If **true**, exclude all sub slugs, otherwise include all content under current selected **parent slug**. `true` (or no value) turns it on, `false` (the default) off; any other value answers 400.',
              required: false,
              schema: {
                type: 'boolean',
                example: true,
                default: false,
              },
            },
            {
              name: 'version',
              in: 'query',
              description:
                'Links version: `published` (the default) lists every folder and the published documents only; `draft` (needs a preview token) lists every folder and document, published or not.',
              required: false,
              schema: {
                type: 'string',
                enum: ['published', 'draft'],
                example: 'draft',
              },
            },
            {
              name: 'cv',
              in: 'query',
              description: 'Cache version.',
              required: false,
              schema: {
                type: 'string',
                example: '1706217382028',
              },
            },
            {
              name: 'token',
              in: 'query',
              description:
                'A public or preview API token (`pub_…` or `prv_…`, Space Settings → Tokens). Drafts (`version=draft`) need a preview token.',
              required: true,
              schema: {
                type: 'string',
                example: 'pub_P55XxPv0j5hoGQXZx47s3CANlVicUoa11sqaVd',
              },
            },
          ],
          responses: {
            '200': {
              description: 'Return the Links Object if the request succeeded.',
              content: {
                'application/json': {
                  schema: {
                    $ref: '#/components/schemas/LocalessLinks',
                  },
                },
              },
            },
          },
          security: [
            {
              apikey: [],
            },
          ],
        },
      },
      '/api/cdn/v1/spaces/{spaceId}/contents/slugs/{contentSlug}': {
        get: {
          tags: ['Contents'],
          summary: 'Get Content by Slug',
          description:
            'The endpoint allows you to retrieve a specific Content by the content full slug. ' +
            'In case cache version is not present, it will redirect to the latest version.',
          operationId: 'getContentBySlug',
          parameters: [
            {
              name: 'spaceId',
              in: 'path',
              description: 'Unique identifier for the Space object.',
              required: true,
              schema: {
                type: 'string',
                example: EXAMPLE_IDS.space,
              },
            },
            {
              name: 'contentSlug',
              in: 'path',
              description: 'Content full slug.',
              required: true,
              schema: {
                type: 'string',
                example: 'legal/policy',
              },
            },
            {
              name: 'cv',
              in: 'query',
              description: 'Cache version.',
              required: false,
              schema: {
                type: 'string',
                example: '1706217382028',
              },
            },
            {
              name: 'locale',
              in: 'query',
              description: 'Locale unique identifier (ISO 639-1).',
              required: false,
              schema: {
                type: 'string',
                example: 'en',
              },
            },
            {
              name: 'version',
              in: 'query',
              description: 'Content version: `published` (the default) or `draft` (needs a preview token).',
              required: false,
              schema: {
                type: 'string',
                enum: ['published', 'draft'],
                example: 'draft',
              },
            },
            {
              name: 'token',
              in: 'query',
              description:
                'A public or preview API token (`pub_…` or `prv_…`, Space Settings → Tokens). Drafts (`version=draft`) need a preview token.',
              required: true,
              schema: {
                type: 'string',
                example: 'pub_P55XxPv0j5hoGQXZx47s3CANlVicUoa11sqaVd',
              },
            },
            {
              name: 'resolveAsset',
              in: 'query',
              description:
                'Resolve all assets. `true` (or no value) turns it on, `false` (the default) off; any other value answers 400. When on, the answer always has `assets`, empty when there is nothing to resolve.',
              required: false,
              schema: {
                type: 'boolean',
                example: true,
              },
            },
            {
              name: 'resolveReference',
              in: 'query',
              description:
                'Resolve all references. `true` (or no value) turns it on, `false` (the default) off; any other value answers 400. When on, the answer always has `references`, empty when there is nothing to resolve.',
              required: false,
              schema: {
                type: 'boolean',
                example: true,
              },
            },
            {
              name: 'resolveLink',
              in: 'query',
              description:
                'Resolve all links. `true` (or no value) turns it on, `false` (the default) off; any other value answers 400. When on, the answer always has `links`, empty when there is nothing to resolve.',
              required: false,
              schema: {
                type: 'boolean',
                example: true,
              },
            },
          ],
          responses: {
            '200': {
              description: 'Return the Content Object if the request succeeded.',
              content: {
                'application/json': {
                  schema: {
                    $ref: '#/components/schemas/LocalessContent',
                  },
                },
              },
            },
          },
          security: [
            {
              apikey: [],
            },
          ],
        },
      },
      '/api/cdn/v1/spaces/{spaceId}/contents/{contentId}': {
        get: {
          tags: ['Contents'],
          summary: 'Get Content By ID',
          description:
            'The endpoint allows you to retrieve a specific Content by Unique identifier for the Content object. ' +
            'In case cache version is not present, it will redirect to the latest version.',
          operationId: 'getContentById',
          parameters: [
            {
              name: 'spaceId',
              in: 'path',
              description: 'Unique identifier for the Space object.',
              required: true,
              schema: {
                type: 'string',
                example: EXAMPLE_IDS.space,
              },
            },
            {
              name: 'contentId',
              in: 'path',
              description: 'Unique identifier for the Content object.',
              required: true,
              schema: {
                type: 'string',
                example: EXAMPLE_IDS.document,
              },
            },
            {
              name: 'cv',
              in: 'query',
              description: 'Cache version.',
              required: false,
              schema: {
                type: 'string',
                example: '1706217382028',
              },
            },
            {
              name: 'locale',
              in: 'query',
              description: 'Locale unique identifier (ISO 639-1).',
              required: false,
              schema: {
                type: 'string',
                example: 'en',
              },
            },
            {
              name: 'version',
              in: 'query',
              description: 'Content version: `published` (the default) or `draft` (needs a preview token).',
              required: false,
              schema: {
                type: 'string',
                enum: ['published', 'draft'],
                example: 'draft',
              },
            },
            {
              name: 'token',
              in: 'query',
              description:
                'A public or preview API token (`pub_…` or `prv_…`, Space Settings → Tokens). Drafts (`version=draft`) need a preview token.',
              required: true,
              schema: {
                type: 'string',
                example: 'pub_P55XxPv0j5hoGQXZx47s3CANlVicUoa11sqaVd',
              },
            },
            {
              name: 'resolveAsset',
              in: 'query',
              description:
                'Resolve all assets. `true` (or no value) turns it on, `false` (the default) off; any other value answers 400. When on, the answer always has `assets`, empty when there is nothing to resolve.',
              required: false,
              schema: {
                type: 'boolean',
                example: true,
              },
            },
            {
              name: 'resolveReference',
              in: 'query',
              description:
                'Resolve all references. `true` (or no value) turns it on, `false` (the default) off; any other value answers 400. When on, the answer always has `references`, empty when there is nothing to resolve.',
              required: false,
              schema: {
                type: 'boolean',
                example: true,
              },
            },
            {
              name: 'resolveLink',
              in: 'query',
              description:
                'Resolve all links. `true` (or no value) turns it on, `false` (the default) off; any other value answers 400. When on, the answer always has `links`, empty when there is nothing to resolve.',
              required: false,
              schema: {
                type: 'boolean',
                example: true,
              },
            },
          ],
          responses: {
            '200': {
              description: 'Return the Content Object if the request succeeded.',
              content: {
                'application/json': {
                  schema: {
                    $ref: '#/components/schemas/LocalessContent',
                  },
                },
              },
            },
          },
          security: [
            {
              apikey: [],
            },
          ],
        },
      },
      '/api/cdn/v1/spaces/{spaceId}/assets/{assetId}': {
        get: {
          tags: ['Assets'],
          summary: 'Get Asset By ID',
          description: 'The endpoint allows you to retrieve a specific Asset by Unique identifier for the Asset object.',
          operationId: 'getAssetById',
          parameters: [
            {
              name: 'spaceId',
              in: 'path',
              description: 'Unique identifier for the Space object.',
              required: true,
              schema: {
                type: 'string',
                example: EXAMPLE_IDS.space,
              },
            },
            {
              name: 'assetId',
              in: 'path',
              description: 'Unique identifier for the Asset object.',
              required: true,
              schema: {
                type: 'string',
                example: EXAMPLE_IDS.asset,
              },
            },
            {
              name: 'w',
              in: 'query',
              description: 'Asset width in pixels. Only applied to images; ignored otherwise.',
              required: false,
              schema: {
                type: 'integer',
                example: 250,
              },
            },
            {
              name: 'h',
              in: 'query',
              description: 'Asset height in pixels. Only applied to images; ignored otherwise.',
              required: false,
              schema: {
                type: 'integer',
                example: 250,
              },
            },
            {
              name: 'q',
              in: 'query',
              description:
                'Image quality (1-100). When omitted, each encoder applies its own default: JPEG and WebP 80, ' +
                'AVIF 50. Ignored for PNG, which is lossless.',
              required: false,
              schema: {
                type: 'integer',
                minimum: 1,
                maximum: 100,
                example: 80,
              },
            },
            {
              name: 'f',
              in: 'query',
              description:
                'Output image format. Nothing is converted implicitly - omit this and the stored format is kept, ' +
                'though the image is still re-encoded at that format default quality. ' +
                'Passing webp or avif is the recommended way to reduce transfer size.',
              required: false,
              schema: {
                type: 'string',
                enum: ['webp', 'jpeg', 'png', 'avif'],
                example: 'webp',
              },
            },
            {
              name: 'fit',
              in: 'query',
              description:
                'How the image is fitted when both w and h are given. Ignored with a single dimension, ' +
                'since the aspect ratio is preserved regardless.',
              required: false,
              schema: {
                type: 'string',
                enum: ['cover', 'contain', 'inside', 'outside', 'fill'],
                example: 'inside',
              },
            },
            {
              name: 'thumbnail',
              in: 'query',
              description:
                'In case you have a video or animated image like WebP/Gif, and you wish to generate thumbnail. `true` (or no value) turns it on, `false` (the default) off; any other value answers 400.',
              required: false,
              schema: {
                type: 'boolean',
                example: false,
              },
            },
          ],
          responses: {
            '200': {
              description: 'Returns Asset file.',
              content: {
                'image/*': {
                  schema: {
                    type: 'string',
                    format: 'binary',
                  },
                },
                'application/*': {
                  schema: {
                    type: 'string',
                    format: 'binary',
                  },
                },
              },
            },
          },
        },
      },
      '/api/cdn/v1/spaces/{spaceId}/assets/{assetId}/original': {
        get: {
          tags: ['Assets'],
          summary: 'Get Asset Original',
          description:
            'Returns the stored bytes of an Asset exactly as uploaded, served inline. The transform ' +
            'route re-encodes a still image at its format default quality even with no parameters, so ' +
            'this is the only way to retrieve the original file. A transform parameter here is rejected with 400.',
          operationId: 'getAssetOriginal',
          parameters: [
            {
              name: 'spaceId',
              in: 'path',
              description: 'Unique identifier for the Space object.',
              required: true,
              schema: { type: 'string', example: EXAMPLE_IDS.space },
            },
            {
              name: 'assetId',
              in: 'path',
              description: 'Unique identifier for the Asset object.',
              required: true,
              schema: { type: 'string', example: EXAMPLE_IDS.asset },
            },
          ],
          responses: {
            '200': {
              description: 'Returns the stored Asset file.',
              content: {
                'image/*': { schema: { type: 'string', format: 'binary' } },
                'application/*': { schema: { type: 'string', format: 'binary' } },
              },
            },
          },
        },
      },
      '/api/cdn/v1/spaces/{spaceId}/assets/{assetId}/download': {
        get: {
          tags: ['Assets'],
          summary: 'Download Asset',
          description:
            'Returns the stored bytes of an Asset with an attachment disposition, so the browser saves ' +
            'rather than displays it. Applies no transform.',
          operationId: 'downloadAsset',
          parameters: [
            {
              name: 'spaceId',
              in: 'path',
              description: 'Unique identifier for the Space object.',
              required: true,
              schema: { type: 'string', example: EXAMPLE_IDS.space },
            },
            {
              name: 'assetId',
              in: 'path',
              description: 'Unique identifier for the Asset object.',
              required: true,
              schema: { type: 'string', example: EXAMPLE_IDS.asset },
            },
          ],
          responses: {
            '200': {
              description: 'Returns the stored Asset file as an attachment.',
              content: {
                'image/*': { schema: { type: 'string', format: 'binary' } },
                'application/*': { schema: { type: 'string', format: 'binary' } },
              },
            },
          },
        },
      },
    },
    components: {
      schemas: schemasDefinition,
      securitySchemes: {
        apikey: {
          type: 'apiKey',
          in: 'query',
          name: 'token',
        },
      },
    },
  };

  return openApi;
}

/** The component a schema is described by, from the schema's name. */
type ComponentNameOf = (id: string) => string;

/**
 * The component of each schema, named as the CLI's `type generate` names its type (`schemaTypeName`: `hero-banner` is
 * `HeroBanner`). Names stored before 5.0.0 or imported from Localess 4 can take the name of another schema or of a fixed
 * component: in the order of the names, the later one takes the first free `2`, `3`, … (`LocalessAssets2`).
 */
function componentNames(ids: string[], fixed: string[]): ComponentNameOf {
  const taken = new Set(fixed);
  const names = new Map<string, string>();
  for (const id of [...ids].sort()) {
    let name = schemaTypeName(id);
    for (let count = 2; taken.has(name); count++) name = `${schemaTypeName(id)}${count}`;
    taken.add(name);
    names.set(id, name);
  }
  return id => names.get(id) ?? schemaTypeName(id);
}

/**
 * One of `schemas`, told apart by `_schema`. The value is the schema's name (`docArticle`) and not its component's
 * (`DocArticle`), which is what OpenAPI takes it for without the `mapping`.
 */
function oneOfSchemas(schemas: string[], nameOf: ComponentNameOf): Pick<SchemaObject, 'oneOf' | 'discriminator'> {
  const refs = schemas.map((id): [string, string] => [id, `#/components/schemas/${nameOf(id)}`]);
  return {
    oneOf: refs.map(([, $ref]) => ({ $ref })),
    discriminator: { propertyName: '_schema', mapping: Object.fromEntries(refs) },
  };
}

/**
 * The component of a schema: its name and its definition.
 * @param {string} id the schema's name
 * @param {Schema} schema the schema
 * @param {ComponentNameOf} nameOf the component of any schema of the space
 * @param {Map<string, Schema>} schemas all schemas of the space, by name
 * @return {[string, SchemaObject | ReferenceObject]} the name and the definition
 */
export function schemaToOpenApiSchemaDefinition(
  id: string,
  schema: Schema,
  nameOf: ComponentNameOf = schemaTypeName,
  schemas: ReadonlyMap<string, Schema> = new Map(),
): [string, SchemaObject | ReferenceObject] {
  const pascalName = nameOf(id);
  if (schema.type === SchemaType.ENUM) {
    return [
      pascalName,
      {
        type: 'string',
        enum: schema.values?.map(it => it.value),
        ...(schema.deprecated && { deprecated: true }),
        description: described(schema.description, deprecationOf(schema), ...deprecatedValues(schema.values ?? [])),
      },
    ];
  }
  if (schema.type === SchemaType.NODE || schema.type === SchemaType.ROOT) {
    const required = ['_id', '_schema'];
    schema.fields?.filter(it => isFieldRequired(it, schemas)).forEach(it => required.push(it.name));
    const schemasDefinition: Record<string, SchemaObject | ReferenceObject> = {
      _id: {
        type: 'string',
        format: 'uuid',
        description: 'Unique identifier of a component in a content.',
        example: 'a8ca3ed3-6613-4fb6-ae4e-5b846eb5775c',
      },
      _schema: {
        type: 'string',
        enum: [id],
        description: 'Unique identifier for the Schema object.',
      },
    };
    for (const item of schema.fields?.sort((a, b) => a.name.localeCompare(b.name)) || []) {
      const [name, schema] = fieldToOpenApiSchemaDefinition(item, nameOf, schemas);
      schemasDefinition[name] = item.deprecated ? deprecatedDefinition(schema, item) : schema;
    }
    return [
      pascalName,
      {
        type: 'object',
        ...(schema.deprecated && { deprecated: true }),
        description: described(schema.description, deprecationOf(schema)),
        required: required,
        properties: schemasDefinition,
      },
    ];
  }
  return [
    pascalName,
    {
      type: 'string',
    },
  ];
}

/** Paragraphs of a description, `undefined` without any. */
const described = (...paragraphs: (string | undefined)[]): string | undefined => paragraphs.filter(Boolean).join('\n\n') || undefined;

const deprecationOf = (it: Deprecatable): string | undefined =>
  it.deprecated && it.deprecatedDescription ? `Deprecated: ${it.deprecatedDescription}` : undefined;

/** OpenAPI has no mark for one value of an `enum`: the description says which ones are deprecated. */
const deprecatedValues = (values: SchemaEnumValue[]): string[] =>
  values
    .filter(it => it.deprecated)
    .map(it => `Deprecated value \`${it.value}\`${it.deprecatedDescription ? `: ${it.deprecatedDescription}` : ''}`);

/**
 * A field's definition marked `deprecated`, its message after the description. A `$ref` moves into `allOf`: OpenAPI 3.0
 * ignores everything next to one.
 */
function deprecatedDefinition(definition: SchemaObject | ReferenceObject, field: SchemaField): SchemaObject {
  if ('$ref' in definition) {
    return { deprecated: true, description: described(field.description, deprecationOf(field)), allOf: [{ $ref: definition.$ref }] };
  }
  return { ...definition, deprecated: true, description: described(definition.description, deprecationOf(field)) };
}

/**
 * A list's limits. An emptied list is stored as `[]`, so only a required one always holds its minimum: the description
 * says the minimum of any other.
 */
function entryLimitsOf(
  field: SchemaListField,
  schemas: ReadonlyMap<string, Schema>,
): Pick<SchemaObject, 'description' | 'minItems' | 'maxItems'> {
  const { min, max } = entryLimits(field, schemas);
  const required = isFieldRequired(field, schemas);
  return {
    description: described(
      field.description,
      !required && min ? `Empty, or at least ${min} ${min === 1 ? 'entry' : 'entries'}.` : undefined,
    ),
    minItems: required ? min : undefined,
    maxItems: max,
  };
}

/** OpenAPI has no earliest or latest date: the description says them. */
const dateLimitsOf = ({ minDate, maxDate }: SchemaFieldDateLimits): string | undefined =>
  [minDate && `Not before ${minDate}.`, maxDate && `Not after ${maxDate}.`].filter(Boolean).join(' ') || undefined;

/**
 * Convert from Internal to OpenAPI
 * @param {SchemaField} field
 * @param {ComponentNameOf} nameOf the component of any schema of the space
 * @param {Map<string, Schema>} schemas all schemas of the space, by name
 * @return {OpenApiSchema} OpenApiSchema
 */
export function fieldToOpenApiSchemaDefinition(
  field: SchemaField,
  nameOf: ComponentNameOf = schemaTypeName,
  schemas: ReadonlyMap<string, Schema> = new Map(),
): [string, SchemaObject | ReferenceObject] {
  if (field.kind === SchemaFieldKind.TEXT || field.kind === SchemaFieldKind.TEXTAREA || field.kind === SchemaFieldKind.MARKDOWN) {
    return [
      field.name,
      {
        type: 'string',
        minLength: field.minLength,
        maxLength: field.maxLength,
        description: field.description,
      },
    ];
  }
  if (field.kind === SchemaFieldKind.RICH_TEXT) {
    return [
      field.name,
      {
        description: field.description,
        $ref: '#/components/schemas/LocalessContentRichText',
      },
    ];
  }
  if (field.kind === SchemaFieldKind.NUMBER) {
    return [
      field.name,
      {
        type: 'number',
        minimum: field.minValue,
        maximum: field.maxValue,
        description: field.description,
      },
    ];
  }
  if (field.kind === SchemaFieldKind.COLOR) {
    return [
      field.name,
      {
        type: 'string',
        pattern: '^#[0-9a-f]{6}$',
        description: field.description,
      },
    ];
  }
  if (field.kind === SchemaFieldKind.DATE) {
    return [
      field.name,
      {
        type: 'string',
        format: 'date',
        description: described(field.description, dateLimitsOf(field)),
      },
    ];
  }
  if (field.kind === SchemaFieldKind.DATETIME) {
    return [
      field.name,
      {
        type: 'string',
        // Wall-clock time without a time zone: no RFC 3339 `date-time`, which needs seconds and an offset.
        pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}(:\\d{2})?$',
        description: described(field.description, dateLimitsOf(field)),
      },
    ];
  }
  if (field.kind === SchemaFieldKind.BOOLEAN) {
    return [
      field.name,
      {
        type: 'boolean',
        description: field.description,
      },
    ];
  }
  if (field.kind === SchemaFieldKind.OPTION) {
    const pascalName = nameOf(field.source || 'unknown');
    return [
      field.name,
      {
        description: field.description,
        $ref: `#/components/schemas/${pascalName}`,
      },
    ];
  }
  if (field.kind === SchemaFieldKind.OPTIONS) {
    const pascalName = nameOf(field.source);
    return [
      field.name,
      {
        type: 'array',
        ...entryLimitsOf(field, schemas),
        items: {
          $ref: `#/components/schemas/${pascalName}`,
        },
      },
    ];
  }
  if (field.kind === SchemaFieldKind.LINK) {
    return [
      field.name,
      {
        description: field.description,
        $ref: '#/components/schemas/LocalessContentLink',
      },
    ];
  }
  if (field.kind === SchemaFieldKind.REFERENCE) {
    return [
      field.name,
      {
        description: field.description,
        $ref: '#/components/schemas/LocalessContentReference',
      },
    ];
  }
  if (field.kind === SchemaFieldKind.REFERENCES) {
    return [
      field.name,
      {
        type: 'array',
        ...entryLimitsOf(field, schemas),
        items: {
          $ref: '#/components/schemas/LocalessContentReference',
        },
      },
    ];
  }
  if (field.kind === SchemaFieldKind.ASSET) {
    return [
      field.name,
      {
        description: field.description,
        $ref: '#/components/schemas/LocalessContentAsset',
      },
    ];
  }
  if (field.kind === SchemaFieldKind.ASSETS) {
    return [
      field.name,
      {
        type: 'array',
        ...entryLimitsOf(field, schemas),
        items: {
          $ref: '#/components/schemas/LocalessContentAsset',
        },
      },
    ];
  }
  if (field.kind === SchemaFieldKind.SCHEMA) {
    return [
      field.name,
      {
        description: field.description,
        ...oneOfSchemas(field.schemas ?? [], nameOf),
      },
    ];
  }
  if (field.kind === SchemaFieldKind.SCHEMAS) {
    return [
      field.name,
      {
        type: 'array',
        ...entryLimitsOf(field, schemas),
        items: oneOfSchemas(field.schemas ?? [], nameOf),
      },
    ];
  }
  return [
    'unknown',
    {
      type: 'string',
    },
  ];
}
