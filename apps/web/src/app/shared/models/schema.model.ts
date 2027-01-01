import { AssetFileType, Deprecatable, Schema, SchemaFieldKind, SchemaType } from '@localess/shared';

// UI-only schema helpers (labels, icons, sorting); the schema model itself is in @localess/shared.

export function sortSchema(a: Schema, b: Schema): number {
  if (a.displayName && b.displayName) {
    return a.displayName.localeCompare(b.displayName);
  } else {
    return a.name.localeCompare(b.name);
  }
}

/** "Blue is deprecated: Use Navy", of a schema or an enum's value by its display name. */
export function deprecationText(name: string, { deprecatedDescription }: Deprecatable): string {
  return `${name} is deprecated${deprecatedDescription ? `: ${deprecatedDescription}` : '.'}`;
}

/** A date limit as it is shown: `2026-05-05 18:00` for `2026-05-05T18:00`. */
export const dateLimitText = (limit: string): string => limit.replace('T', ' ');

/** Classes of the "Deprecated" badge, on `hlmBadge variant="outline"`: the variants have no amber. */
export const DEPRECATED_BADGE = 'border-amber-600/30! text-amber-700! dark:border-amber-400/30! dark:text-amber-400!';

export interface FieldTypeDescription {
  name: string;
  description: string;
  icon: string;
}

export const schemaTypeDescriptions: Record<SchemaType, FieldTypeDescription> = {
  [SchemaType.ROOT]: { name: 'Root', icon: 'lucideFileBox', description: 'Root schema, top level schema' },
  [SchemaType.NODE]: { name: 'Node', icon: 'lucideWorkflow', description: 'Node schema, nested schema' },
  [SchemaType.ENUM]: { name: 'Enum', icon: 'lucideList', description: 'Enum schema, list of values' },
};

export interface FieldKindDescription {
  name: string;
  description: string;
  icon: string;
}

export const schemaFieldKindDescriptions: Record<SchemaFieldKind, FieldKindDescription> = {
  [SchemaFieldKind.TEXT]: { name: 'Text', icon: 'lucideType', description: 'Short text field, titles or headlines' },
  [SchemaFieldKind.TEXTAREA]: { name: 'Text Area', icon: 'lucideTextInitial', description: 'Long text field, description' },
  [SchemaFieldKind.RICH_TEXT]: {
    name: 'Rich Text',
    icon: 'lucidePencilRuler',
    description: 'Rich text field, text that includes formatting commands for page layout such as bold, underline, italic, etc.',
  },
  [SchemaFieldKind.MARKDOWN]: { name: 'Markdown', icon: 'tablerMarkdown', description: 'Markdown text field, description' },
  [SchemaFieldKind.NUMBER]: { name: 'Number', icon: 'tablerNumber', description: 'Number field, amount or quantity' },
  [SchemaFieldKind.COLOR]: { name: 'Color', icon: 'lucidePalette', description: 'Color field, background or text color' },
  [SchemaFieldKind.DATE]: { name: 'Date', icon: 'lucideCalendar', description: 'Date field, calendar date picker' },
  [SchemaFieldKind.DATETIME]: {
    name: 'Date and Time',
    icon: 'lucideClock',
    description: 'Date and time field, calendar date and time picker',
  },
  [SchemaFieldKind.BOOLEAN]: { name: 'Boolean', icon: 'lucideToggleLeft', description: 'Boolean field, true or false' },
  [SchemaFieldKind.OPTION]: { name: 'Option (One)', icon: 'lucideList', description: 'Single selection field, dropdown' },
  [SchemaFieldKind.OPTIONS]: { name: 'Options (Multiple)', icon: 'lucideList', description: 'Multiple selection field, dropdown' },
  [SchemaFieldKind.LINK]: { name: 'Link', icon: 'lucideLink', description: 'Link field, external URL or internal resource' },
  [SchemaFieldKind.REFERENCE]: {
    name: 'Reference (One)',
    icon: 'lucideFileSymlink',
    description: 'Reference field, to a internal resource',
  },
  [SchemaFieldKind.REFERENCES]: {
    name: 'References (Multiple)',
    icon: 'lucideFileSymlink',
    description: 'References field, to multiple internal resources',
  },
  [SchemaFieldKind.ASSET]: { name: 'Asset (One)', icon: 'lucidePaperclip', description: 'Asset field, image, video or file' },
  [SchemaFieldKind.ASSETS]: {
    name: 'Assets (Multiple)',
    icon: 'lucidePaperclip',
    description: 'Assets field, multiple images, videos or files',
  },
  [SchemaFieldKind.SCHEMA]: { name: 'Schema (One)', icon: 'lucideToyBrick', description: 'Schema field, to a internal schema' },
  [SchemaFieldKind.SCHEMAS]: {
    name: 'Schemas (Multiple)',
    icon: 'lucideToyBrick',
    description: 'Schemas field, to multiple internal schemas',
  },
};

export const assetFileTypeDescriptions: Record<AssetFileType, FieldKindDescription> = {
  [AssetFileType.ANY]: { name: 'Any File', icon: 'lucideFile', description: 'All type of files.' },
  [AssetFileType.IMAGE]: {
    name: 'Images',
    icon: 'lucideFileImage',
    description: 'Image or graphical files including both bitmap and vector still images.',
  },
  [AssetFileType.VIDEO]: { name: 'Videos', icon: 'lucideFileVideoCamera', description: 'Videos files.' },
  [AssetFileType.AUDIO]: { name: 'Audio', icon: 'lucideFileMusic', description: 'Audio or music files.' },
  [AssetFileType.TEXT]: {
    name: 'Text Documents',
    icon: 'lucideFileText',
    description: 'Text-only files including any human-readable content, source code, or textual data.',
  },
  [AssetFileType.APPLICATION]: {
    name: 'Application Documents',
    icon: 'lucideFileDigit',
    description: "Any kind of binary data that doesn't fall explicitly into one of the other types.",
  },
};
