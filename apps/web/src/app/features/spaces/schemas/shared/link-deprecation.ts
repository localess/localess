import { FormGroup, FormRecord } from '@angular/forms';

/**
 * Keeps the form of a schema, a field or an enum's value to what can be stored with its `deprecated`: the message only
 * while it is on (out of the form's value, and not checked, otherwise), and a field's Required off, and not to be turned
 * on, for as long (the server refuses both together, `DEPRECATED_REQUIRED`). Changed back before a save, the message and
 * Required are as they were.
 */
export function linkDeprecation(form: FormGroup | FormRecord): void {
  const { deprecated, deprecatedDescription, required } = form.controls;
  let before: unknown;
  const follow = (): void => {
    const on = deprecated.value === true;
    if (on !== deprecatedDescription.enabled) {
      if (on) deprecatedDescription.enable();
      else deprecatedDescription.disable();
    }
    // A field's only.
    if (!required || on === required.disabled) return;
    if (on) {
      before = required.value;
      required.setValue(false);
      required.disable();
    } else {
      required.enable();
      required.setValue(before);
    }
  };
  follow();
  // The controls are the form's own: they go together.
  deprecated.valueChanges.subscribe(follow);
}
