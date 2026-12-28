import { TestBed } from '@angular/core/testing';
import { USER_ROLES } from '@localess/shared';
import { roleLabel } from '@shared/models/user-role.model';

import { RoleLabelComponent } from './role-label.component';

describe('RoleLabelComponent', () => {
  it('shows an icon and the label of every role, and None without one', () => {
    for (const role of [...USER_ROLES, null]) {
      const fixture = TestBed.createComponent(RoleLabelComponent);
      fixture.componentRef.setInput('role', role);
      fixture.detectChanges();
      const element = fixture.nativeElement as HTMLElement;

      expect(element.textContent?.trim()).toBe(roleLabel(role));
      expect(element.querySelector('ng-icon svg')).not.toBeNull();
    }
  });
});
