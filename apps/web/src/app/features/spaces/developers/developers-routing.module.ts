import { CUSTOM_ELEMENTS_SCHEMA, NgModule } from '@angular/core';
import { RouterModule, Routes } from '@angular/router';
import { roleGuard } from '@core/guards/role.guard';
import { SPACE_ADMINS } from '@localess/shared';
import { BreadcrumbItem } from '@shared/models/breadcrumb.model';

import { DevelopersComponent } from './developers.component';
import { OpenApiComponent } from './open-api/open-api.component';
import { WebhookDetailComponent } from './webhooks/webhook-detail/webhook-detail.component';
import { WebhooksComponent } from './webhooks/webhooks.component';

const routes: Routes = [
  { path: '', redirectTo: 'open-api', pathMatch: 'full' },
  {
    path: '',
    component: DevelopersComponent,
    children: [
      {
        path: 'webhooks',
        canActivate: [roleGuard(SPACE_ADMINS)],
        data: {
          breadcrumb: {
            label: 'Webhooks',
          } satisfies BreadcrumbItem,
        },
        children: [
          {
            path: '',
            component: WebhooksComponent,
          },
          {
            path: ':webhookId',
            component: WebhookDetailComponent,
            data: {
              breadcrumb: {
                label: 'Details',
              } satisfies BreadcrumbItem,
            },
          },
        ],
      },
      {
        path: 'open-api',
        component: OpenApiComponent,
        data: {
          breadcrumb: {
            label: 'Open API',
          } satisfies BreadcrumbItem,
        },
      },
    ],
  },
];

@NgModule({
  imports: [RouterModule.forChild(routes)],
  exports: [RouterModule],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
})
export class DevelopersRoutingModule {}
