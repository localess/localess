import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { Router, RouterModule } from '@angular/router';
import { Space } from '@localess/shared';
import { provideIcons } from '@ng-icons/core';
import {
  lucideFingerprintPattern,
  lucideGlobe,
  lucideLayoutDashboard,
  lucideShredder,
  lucideUsers,
  lucideVectorSquare,
  lucideWebhook,
} from '@ng-icons/lucide';
import { HlmIconImports } from '@spartan-ng/helm/icon';
import { HlmTabsImports } from '@spartan-ng/helm/tabs';

interface TabItem {
  icon: string;
  link: string;
  label: string;
  colorActive?: string;
  colorInactive?: string;
}

@Component({
  selector: 'll-spaces-settings',
  templateUrl: './settings.component.html',
  styleUrls: ['./settings.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterModule, HlmTabsImports, HlmIconImports],
  providers: [
    provideIcons({
      lucideLayoutDashboard,
      lucideGlobe,
      lucideVectorSquare,
      lucideFingerprintPattern,
      lucideShredder,
      lucideUsers,
      lucideWebhook,
    }),
  ],
})
export class SettingsComponent {
  private readonly router = inject(Router);

  // Input
  spaceId = input.required<string>();

  space?: Space;
  activeTab = signal('general');
  tabItems: TabItem[] = [
    { icon: 'lucideLayoutDashboard', label: 'General', link: 'general' },
    { icon: 'lucideGlobe', label: 'Locales', link: 'locales' },
    { icon: 'lucideVectorSquare', label: 'Visual Editor', link: 'visual-editor' },
    { icon: 'lucideFingerprintPattern', label: 'Access Tokens', link: 'tokens' },
    { icon: 'lucideWebhook', label: 'Webhooks', link: 'webhooks' },
    { icon: 'lucideUsers', label: 'Members', link: 'members' },
    {
      icon: 'lucideShredder',
      label: 'Danger Zone',
      link: 'danger-zone',
      colorActive: 'text-destructive!',
      // 80 %: less than that is under 4.5:1 on the page, in both themes.
      colorInactive: 'text-destructive/80!',
    },
  ];

  constructor() {
    // The part after `settings`, not the last one: a webhook's page is below its tab.
    const tab = /\/settings\/([^/?#]+)/.exec(this.router.url)?.[1];
    if (tab) this.activeTab.set(tab);
  }

  onTabActivated(tabLink: string) {
    this.activeTab.set(tabLink);
    this.router.navigate(['features', 'spaces', this.spaceId(), 'settings', tabLink]);
  }
}
