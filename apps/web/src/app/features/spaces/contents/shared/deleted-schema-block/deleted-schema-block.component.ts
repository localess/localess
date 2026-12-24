import { ClipboardModule } from '@angular/cdk/clipboard';
import { ChangeDetectionStrategy, Component, computed, inject, input, OnInit, output } from '@angular/core';
import { NotificationService } from '@core/services/notification.service';
import { SpaceStore } from '@core/stores/space.store';
import { ContentSummaryWithPath } from '@core/utils/content-summaries';
import { AssetFileSummary, ContentData, ContentKind, isContentBlock } from '@localess/shared';
import { provideIcons } from '@ng-icons/core';
import { lucideChevronRight, lucideCopy, lucideTrash, lucideTriangleAlert } from '@ng-icons/lucide';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmIconImports } from '@spartan-ng/helm/icon';
import { HlmItemImports } from '@spartan-ng/helm/item';
import { HlmTooltipImports } from '@spartan-ng/helm/tooltip';

import { SchemaSelectChange } from '../../edit-document-schema/edit-document-schema.model';

/** One stored key of a block, as the read-only view shows it. */
export interface StoredEntry {
  key: string;
  /** The key for people: `title`, or `title (de)` for `title_i18n_de`. */
  label: string;
  /** The value as text, what Copy copies; none for a key that holds blocks. */
  text?: string;
  /** The blocks the key holds, each openable. */
  blocks?: ContentData[];
}

/** What says what a document or a file of the space is called; an id it doesn't have is one deleted. */
export interface StoredEntryLookups {
  contentById: ReadonlyMap<string, ContentSummaryWithPath>;
  assetFileById?: ReadonlyMap<string, AssetFileSummary>;
}

interface TextNode {
  type?: string;
  text?: string;
  content?: TextNode[];
}

/** The text of a TipTap document: its blocks one per line. */
function richTextPlain(node: TextNode): string {
  if (typeof node.text === 'string') return node.text;
  if (node.type === 'hardBreak') return '\n';
  const children = node.content ?? [];
  const inline = children.every(it => typeof it.text === 'string' || it.type === 'hardBreak');
  return children.map(richTextPlain).join(inline ? '' : '\n');
}

function documentText(id: string, lookups: StoredEntryLookups): string {
  const content = lookups.contentById.get(id);
  return content?.kind === ContentKind.DOCUMENT ? `${content.name} (${content.fullSlug})` : `a deleted document (${id})`;
}

function pointerText(value: Record<string, unknown>, lookups: StoredEntryLookups): string | undefined {
  const uri = typeof value['uri'] === 'string' ? value['uri'] : '';
  switch (value['kind']) {
    case 'link':
      return value['type'] === 'content' ? `Link to ${documentText(uri, lookups)}` : `Link to ${uri}`;
    case 'reference':
      return `Reference to ${documentText(uri, lookups)}`;
    case 'asset': {
      if (!lookups.assetFileById) return `File ${uri}`;
      const file = lookups.assetFileById.get(uri);
      return file ? `File ${file.name}${file.extension}` : `A deleted file (${uri})`;
    }
    default:
      return undefined;
  }
}

function valueText(value: unknown, lookups: StoredEntryLookups): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    if (value.every(it => typeof it === 'string')) return value.join(', ');
    const lines = value.map(it => (it && typeof it === 'object' ? pointerText(it as Record<string, unknown>, lookups) : undefined));
    if (lines.every(it => it !== undefined)) return lines.join('\n');
  } else if (value && typeof value === 'object') {
    if ((value as TextNode).type === 'doc') return richTextPlain(value as TextNode);
    const pointer = pointerText(value as Record<string, unknown>, lookups);
    if (pointer !== undefined) return pointer;
  }
  return JSON.stringify(value, null, 2);
}

/**
 * Every key a block stores but `_id` and `_schema`, sorted, with its value as text, or the blocks it holds. Used when
 * the block's schema was deleted: then nothing says what its keys are but what they hold.
 */
export function storedEntries(data: ContentData, lookups: StoredEntryLookups): StoredEntry[] {
  return Object.keys(data)
    .filter(key => key !== '_id' && key !== '_schema' && key !== 'schema' && data[key] !== undefined && data[key] !== null)
    .sort()
    .map(key => {
      const value = data[key];
      const i18n = /^(.+)_i18n_(.+)$/.exec(key);
      const label = i18n ? `${i18n[1]} (${i18n[2]})` : key;
      if (isContentBlock(value)) return { key, label, blocks: [value] };
      if (Array.isArray(value) && value.length > 0 && value.every(isContentBlock)) return { key, label, blocks: value };
      return { key, label, text: valueText(value, lookups) };
    });
}

/**
 * A block, or a document, whose schema was deleted: its content can be read and copied, not edited, since nothing says
 * what its fields are. The blocks it holds can be opened.
 */
@Component({
  selector: 'll-deleted-schema-block',
  templateUrl: './deleted-schema-block.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ClipboardModule, HlmButtonImports, HlmIconImports, HlmItemImports, HlmTooltipImports],
  providers: [provideIcons({ lucideChevronRight, lucideCopy, lucideTrash, lucideTriangleAlert })],
})
export class DeletedSchemaBlockComponent implements OnInit {
  private readonly spaceStore = inject(SpaceStore);
  private readonly notificationService = inject(NotificationService);

  readonly data = input.required<ContentData>();
  /** Whether the block can be removed from the block that holds it: a document can't. */
  readonly removable = input(false);
  /** Opens a block it holds. */
  readonly open = output<SchemaSelectChange>();
  /** Removes it from the block that holds it. */
  readonly remove = output<void>();

  readonly entries = computed(() =>
    storedEntries(this.data(), {
      contentById: this.spaceStore.contentById(),
      assetFileById: this.spaceStore.assetFilesLoaded() ? this.spaceStore.assetFileById() : undefined,
    }),
  );

  ngOnInit(): void {
    this.spaceStore.loadAssetFiles();
  }

  /** A block's schema as people read it: its display name, or `#name` for one deleted too. */
  schemaLabel(name: string): string {
    const schema = this.spaceStore.schemas().find(it => it.name === name);
    return schema ? schema.displayName || schema.name : `#${name}`;
  }

  isSchemaDeleted(name: string): boolean {
    return !this.spaceStore.schemas().some(it => it.name === name);
  }

  copied(label: string): void {
    this.notificationService.success(`${label} copied.`);
  }
}
