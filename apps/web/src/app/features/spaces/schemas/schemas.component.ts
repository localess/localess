import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  Injector,
  input,
  OnInit,
  Signal,
  signal,
  viewChild,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { NotificationService } from '@core/services/notification.service';
import { SchemaService } from '@core/services/schema.service';
import { SpaceStore } from '@core/stores/space.store';
import { serverReason } from '@core/utils/api-error';
import { FilterPredicateUtils } from '@core/utils/filter-predicate-utils.service';
import { isSchemaInUse, Schema, SchemaCreate, SchemaType, SchemaUsage } from '@localess/shared';
import { provideIcons } from '@ng-icons/core';
import {
  lucideEllipsisVertical,
  lucideFileBox,
  lucideList,
  lucidePlus,
  lucideReplace,
  lucideTrash,
  lucideWorkflow,
} from '@ng-icons/lucide';
import {
  CONFIRMATION_DIALOG_CONTENT_CLASS,
  ConfirmationDialogComponent,
  ConfirmationDialogContext,
  ConfirmationDialogResult,
} from '@shared/components/confirmation-dialog';
import { DIALOG_WIDTH_LG, DIALOG_WIDTH_SM } from '@shared/components/dialog/dialog-width';
import {
  FilterDef,
  FilterOption,
  FilterToolbarValue,
  LlFilterToolbarImports,
} from '@shared/components/filter-toolbar/filter-toolbar.imports';
import { LlPaginatorImports, Paginator } from '@shared/components/paginator/paginator.imports';
import { LlTableImports, TableDataSource, TableSort } from '@shared/components/table/table.imports';
import { DEPRECATED_BADGE, schemaTypeDescriptions, sortSchema } from '@shared/models/schema.model';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogService } from '@spartan-ng/helm/dialog';
import { HlmDropdownMenuImports } from '@spartan-ng/helm/dropdown-menu';
import { HlmIconImports } from '@spartan-ng/helm/icon';
import { HlmProgressImports } from '@spartan-ng/helm/progress';
import { HlmTooltipImports } from '@spartan-ng/helm/tooltip';
import { of } from 'rxjs';
import { catchError, filter, map, switchMap, take } from 'rxjs/operators';

import { AddDialogComponent } from './add-dialog/add-dialog.component';
import { AddDialogContext } from './add-dialog/add-dialog.model';
import { EditIdDialogComponent, EditIdDialogContext, EditIdDialogResult } from './edit-id-dialog';
import { InUseDialogComponent, InUseDialogContext, InUseDialogResult } from './in-use-dialog';
import { schemaLeft } from './shared/deprecation';

@Component({
  selector: 'll-schemas',
  templateUrl: './schemas.component.html',
  styleUrls: ['./schemas.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CommonModule,
    LlTableImports,
    LlPaginatorImports,
    LlFilterToolbarImports,
    HlmButtonImports,
    HlmIconImports,
    HlmDropdownMenuImports,
    HlmProgressImports,
    HlmTooltipImports,
    HlmBadgeImports,
  ],
  providers: [
    provideIcons({
      lucidePlus,
      lucideEllipsisVertical,
      lucideTrash,
      lucideReplace,
      lucideList,
      lucideFileBox,
      lucideWorkflow,
    }),
  ],
})
export class SchemasComponent implements OnInit, AfterViewInit {
  private readonly router = inject(Router);
  private readonly schemaService = inject(SchemaService);
  private readonly dialog = inject(HlmDialogService);
  private readonly notificationService = inject(NotificationService);
  private readonly injector = inject(Injector);
  private readonly spaceStore = inject(SpaceStore);

  sort = viewChild.required(TableSort);
  paginator = viewChild.required(Paginator);

  // Inputs
  spaceId = input.required<string>();

  /** A schema type's name, icon and description (typed key: the table and the select hand over untyped values). */
  protected readonly schemaTypeDescription = (type: SchemaType) => schemaTypeDescriptions[type];

  displayedColumns: string[] = ['type', 'name', 'description', 'labels', /*'createdAt',*/ 'updatedAt', 'actions'];
  /**
   * Every schema of the space, from `SpaceStore` (live): the editors need them all anyway, so the list is not paged on
   * the server; search, label filter, sort and paging run here (docs/server/pagination.md#not-paged-and-why).
   */
  readonly schemas = computed(() => [...this.spaceStore.schemas()].sort(sortSchema));
  readonly dataSource = new TableDataSource<Schema>(this.schemas, this.injector);
  /** Names (shown as IDs) already taken; content and fields refer to schemas by name. */
  schemaNames = computed(() => this.schemas().map(it => it.name));

  protected readonly deprecatedBadge = DEPRECATED_BADGE;
  /**
   * What each deprecated schema still waits for before it can be deleted, by its name: read again when the schemas
   * change. Only a hint: without it (yet) a schema just shows as deprecated.
   */
  protected readonly deprecatedLeft: Signal<ReadonlyMap<string, string[]>> = toSignal(
    toObservable(computed(() => ({ spaceId: this.spaceId(), schemas: this.schemas() }))).pipe(
      switchMap(({ spaceId, schemas }) => {
        const types = new Map(schemas.filter(it => it.deprecated).map(it => [it.name, it.type]));
        if (!types.size) return of(new Map<string, string[]>());
        return this.schemaService.findDeprecations(spaceId).pipe(
          map(deprecations => {
            const left = new Map<string, string[]>();
            for (const { schema, usage } of deprecations) {
              const type = types.get(schema);
              if (type && usage) left.set(schema, schemaLeft(type, usage));
            }
            return left;
          }),
          catchError((err: unknown) => {
            console.error(err);
            return of(new Map<string, string[]>());
          }),
        );
      }),
    ),
    { initialValue: new Map<string, string[]>() },
  );

  // Loading
  readonly isLoading = computed(() => !this.spaceStore.schemasLoaded());

  //Labels
  readonly labelOptions: Signal<FilterOption[]> = computed(() => {
    const tmp = this.schemas()
      .map(it => it.labels)
      .flat()
      .filter(it => it != undefined)
      .map(it => it!);
    return [...new Set<string>(tmp)].map(label => ({ value: label, label }));
  });

  readonly filters: Signal<FilterDef[]> = computed(() => [
    { key: 'labels', label: 'Labels', options: this.labelOptions(), mode: 'multiple' },
  ]);

  selectedLabels = signal<string[]>([]);

  ngOnInit(): void {
    this.dataSource.filterPredicate = FilterPredicateUtils.create<Schema>({
      searchFields: schema => [schema.name, schema.displayName, schema.description],
      filterFields: [{ key: 'labels', accessor: schema => schema.labels }],
    });
  }

  onFilterChange(value: FilterToolbarValue): void {
    this.selectedLabels.set((value['labels'] as string[]) ?? []);
    this.dataSource.filter = JSON.stringify(value);
  }

  ngAfterViewInit(): void {
    this.dataSource.sort = this.sort();
    this.dataSource.paginator = this.paginator();
  }

  openAddDialog(): void {
    this.dialog
      .open<SchemaCreate, AddDialogContext>(AddDialogComponent, {
        context: {
          reservedNames: this.schemaNames(),
        },
        contentClass: DIALOG_WIDTH_SM,
      })
      .closed$.pipe(
        take(1),
        filter(it => it !== undefined),
        switchMap(it => this.schemaService.create(this.spaceId(), it!)),
      )
      .subscribe({
        next: () => {
          this.notificationService.success('Schema has been created.');
        },
        error: () => {
          this.notificationService.error('Schema can not be created.');
        },
      });
  }

  openEditIdDialog(event: MouseEvent, element: Schema): void {
    // Prevent Default
    event.preventDefault();
    event.stopImmediatePropagation();
    this.schemaService
      .findUsage(this.spaceId(), element.id)
      .pipe(
        // Without the usage, the rename is still offered.
        catchError(() => of(undefined)),
        switchMap(usage =>
          this.dialog
            .open<EditIdDialogResult, EditIdDialogContext>(EditIdDialogComponent, {
              context: {
                name: element.name,
                reservedNames: this.schemaNames(),
                usage,
                deprecated: element.deprecated,
              },
              contentClass: DIALOG_WIDTH_SM,
            })
            .closed$.pipe(take(1)),
        ),
        filter(it => it !== undefined),
      )
      .subscribe(result => {
        if ('deprecate' in result) this.deprecate(element);
        else this.rename(element, result.name);
      });
  }

  private rename(element: Schema, name: string): void {
    this.schemaService.rename(this.spaceId(), element.id, name).subscribe({
      next: () => {
        this.notificationService.success('Schema ID has been updated.');
      },
      error: (err: unknown) => {
        console.error(err);
        this.notifyError('Schema ID can not be updated.', err);
      },
    });
  }

  /** The way out for a schema in use, which is neither renamed nor deleted. */
  private deprecate(element: Schema): void {
    this.schemaService.deprecate(this.spaceId(), element.id).subscribe({
      next: () => {
        this.notificationService.success(`Schema '${element.name}' has been marked as deprecated.`, {
          description: 'Its Settings take a message that says what to use instead.',
        });
      },
      error: (err: unknown) => {
        console.error(err);
        this.notifyError(`Schema '${element.name}' can not be marked as deprecated.`, err);
      },
    });
  }

  onRowSelect(element: Schema): void {
    if (element.type === SchemaType.ROOT || element.type === SchemaType.NODE) {
      this.router.navigate(['features', 'spaces', this.spaceId(), 'schemas', 'comp', element.id]);
    } else if (element.type === SchemaType.ENUM) {
      this.router.navigate(['features', 'spaces', this.spaceId(), 'schemas', 'enum', element.id]);
    }
  }

  /** A schema in use is never deleted (the server refuses too): the dialog says where, and offers to deprecate it. */
  openDeleteDialog(event: MouseEvent, element: Schema): void {
    event.preventDefault();
    event.stopImmediatePropagation();
    this.schemaService
      .findUsage(this.spaceId(), element.id)
      // Without the usage, the delete is still offered; the server refuses it if the schema is in use.
      .pipe(catchError(() => of(undefined)))
      .subscribe(usage => {
        if (usage && isSchemaInUse(usage)) this.openInUseDialog(element, usage);
        else this.confirmDelete(element);
      });
  }

  private openInUseDialog(schema: Schema, usage: SchemaUsage): void {
    this.dialog
      .open<InUseDialogResult, InUseDialogContext>(InUseDialogComponent, {
        context: { schema, usage },
        contentClass: DIALOG_WIDTH_LG,
      })
      .closed$.pipe(
        take(1),
        filter(it => it === true),
      )
      .subscribe(() => this.deprecate(schema));
  }

  private confirmDelete(element: Schema): void {
    this.dialog
      .open<ConfirmationDialogResult, ConfirmationDialogContext>(ConfirmationDialogComponent, {
        context: {
          title: 'Delete Schema',
          content: `Are you sure about deleting Schema with name '${element.name}'.`,
          variant: 'destructive',
        },
        contentClass: CONFIRMATION_DIALOG_CONTENT_CLASS,
      })
      .closed$.pipe(
        take(1),
        filter(it => it || false),
        switchMap(() => this.schemaService.remove(this.spaceId(), element.id)),
      )
      .subscribe({
        next: () => {
          this.notificationService.success(`Schema '${element.name}' has been deleted.`);
        },
        error: (err: unknown) => {
          console.error(err);
          this.notifyError(`Schema '${element.name}' can not be deleted.`, err);
        },
      });
  }

  /**
   * A refusal carries the server's reason as the description: a schema in use (409), or one from before today's rules that
   * breaks one of them (400).
   */
  private notifyError(message: string, error: unknown): void {
    const refused = error instanceof HttpErrorResponse && (error.status === 409 || error.status === 400);
    const reason = refused ? serverReason(error) : undefined;
    if (reason) this.notificationService.error(message, { description: reason });
    else this.notificationService.error(message);
  }
}
