import { LABEL_MAX_LENGTH, LABEL_MIN_LENGTH } from '@localess/shared';
import { zLabel } from '@localess/shared/zod';

import { cutText } from '../../../shared/utils/cut-text.js';

/** `value` cut to `max` characters, with a warning when it was longer (the app's limits). */
export function clipped(value: string | null, name: string, max: number, warn: (warning: string) => void): string | null {
  if (value === null || value.length <= max) return value;
  warn(`${name} cut to ${max} characters`);
  return cutText(value, max);
}

/** The labels the app takes (`zLabel`); each other one is dropped with a warning. */
export function validLabels(labels: string[] | null, warn: (warning: string) => void): string[] | null {
  if (labels === null) return null;
  const kept = labels.filter(label => zLabel.safeParse(label).success);
  for (const label of labels) {
    if (!kept.includes(label)) {
      warn(`label '${label}' dropped: labels are ${LABEL_MIN_LENGTH}-${LABEL_MAX_LENGTH} characters without spaces`);
    }
  }
  return kept;
}
