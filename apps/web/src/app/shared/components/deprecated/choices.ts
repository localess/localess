import { Deprecatable } from '@localess/shared';

/** One entry of a list to choose from. */
export interface Choice<T> {
  item: T;
  /** Deprecated and not chosen before: shown, to say what to use instead, but not to be chosen. */
  disabled: boolean;
  /** The first deprecated one after the others: a separator goes above it. */
  separated: boolean;
}

/**
 * The entries of a list to choose from, in their order, the deprecated ones last. `isKept`: a deprecated one that can
 * still be chosen, because it was already.
 */
export function toChoices<T extends Deprecatable>(items: readonly T[], isKept: (item: T) => boolean = () => false): Choice<T>[] {
  const current = items.filter(it => !it.deprecated).map(item => ({ item, disabled: false, separated: false }));
  const deprecated = items
    .filter(it => it.deprecated)
    .map((item, index) => ({ item, disabled: !isKept(item), separated: index === 0 && current.length > 0 }));
  return [...current, ...deprecated];
}
