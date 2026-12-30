/** The colors an instance label can take (the badge variants of the UI). */
export const INSTANCE_COLORS = ['primary', 'secondary', 'outline', 'destructive'] as const;
export type InstanceColor = (typeof INSTANCE_COLORS)[number];

/**
 * The label that tells installations apart (for example production and test), from `LOCALESS_INSTANCE_NAME` and
 * `LOCALESS_INSTANCE_COLOR`: deployment configuration, so a database copied from one installation to another keeps the
 * label of the installation it runs on.
 */
export interface InstanceLabel {
  name: string;
  color: InstanceColor;
}

/** The largest JSON body the server takes: a schema push, or a translation import (its dialog checks it before sending). */
export const REQUEST_MAX_BYTES = 5 * 1024 * 1024;

/**
 * The most values one JSON body may hold: every text, number, list and object in it counts as one. Checking a body
 * against its zod schema keeps an issue for each wrong value, so a few million of them in 5 MB took all the server's memory.
 */
export const REQUEST_MAX_VALUES = 100_000;

/** Runtime settings the SPA loads from `GET /api/config` before it renders (public: the login page needs them). */
export interface PublicAppConfig {
  auth: {
    loginMessage: string;
    passwordResetByEmail: boolean;
  };
  plugins: { unsplash: boolean };
  /** The locales the connected providers can translate from and to (empty when none is connected). */
  translate: { enabled: boolean; sourceLocales: string[]; targetLocales: string[] };
  /** Absent when the instance is not named. */
  instance?: InstanceLabel;
}
