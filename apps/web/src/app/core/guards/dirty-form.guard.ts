import { DOCUMENT } from '@angular/common';
import { DestroyRef, inject } from '@angular/core';

export interface DirtyFormGuardComponent {
  get isFormDirty(): boolean;
}

export function isFormDirtyGuard<T extends DirtyFormGuardComponent>(component: T): boolean {
  if (component.isFormDirty) {
    return window.confirm('You have unsaved changes. Do you really want to leave?');
  }
  return true;
}

/**
 * The guard's question for what the router doesn't see: a reload (F5, "Reload" after an update) or closing the tab. The
 * browser asks, in its own words. Call it where the component is created.
 */
export function confirmLeavingPage(component: DirtyFormGuardComponent): void {
  const window = inject(DOCUMENT).defaultView;
  const ask = (event: BeforeUnloadEvent) => {
    if (component.isFormDirty) event.preventDefault();
  };
  window?.addEventListener('beforeunload', ask);
  inject(DestroyRef).onDestroy(() => window?.removeEventListener('beforeunload', ask));
}
