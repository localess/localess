import { NgModule } from '@angular/core';
import { RouterModule, Routes } from '@angular/router';
import { BreadcrumbItem } from '@shared/models/breadcrumb.model';

import { DangerZoneComponent } from './danger-zone/danger-zone.component';
import { GeneralComponent } from './general/general.component';
import { LocalesComponent } from './locales/locales.component';
import { MembersComponent } from './members/members.component';
import { SettingsComponent } from './settings.component';
import { TokensComponent } from './tokens/tokens.component';
import { VisualEditorComponent } from './visual-editor/visual-editor.component';
import { WebhookDetailComponent } from './webhooks/webhook-detail/webhook-detail.component';
import { WebhooksComponent } from './webhooks/webhooks.component';

const routes: Routes = [
  { path: '', redirectTo: 'general', pathMatch: 'full' },
  {
    path: '',
    component: SettingsComponent,
    children: [
      {
        path: 'general',
        component: GeneralComponent,
      },
      {
        path: 'locales',
        component: LocalesComponent,
      },
      {
        path: 'visual-editor',
        component: VisualEditorComponent,
      },
      {
        path: 'tokens',
        component: TokensComponent,
      },
      {
        path: 'webhooks',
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
        path: 'members',
        component: MembersComponent,
      },
      {
        path: 'danger-zone',
        component: DangerZoneComponent,
      },
    ],
  },
];

@NgModule({
  imports: [RouterModule.forChild(routes)],
  exports: [RouterModule],
})
export class SettingsRoutingModule {}
