import { WhatsNewRelease } from './whats-new.model';

/**
 * Release notes shown by the What's New dialog, newest first. Ships with the build rather than
 * living in the database: these describe the code the user is running, so they must move with it.
 *
 * Items summarise a release rather than reproducing its change log - the full notes live at
 * https://github.com/localess/localess/releases.
 */
export const WHATS_NEW: WhatsNewRelease[] = [
  {
    version: '5.0.0',
    date: '2026-12-16',
    description:
      'Localess no longer needs Firebase. It runs on your own server as a single Docker image with Postgres, and API tokens now come in three clear types.',
    items: [
      {
        label: 'new',
        title: 'Runs on your own server',
        description:
          'One Docker image serves the app and its APIs, with a built-in Postgres or your own. Admins can bring spaces over from a Firebase install in Admin → Spaces → Import from Firebase.',
      },
      {
        label: 'new',
        title: 'Files on your server or in the cloud',
        description:
          'Assets are stored on the server by default. They can also go to a bucket on AWS S3, Google Cloud Storage or Cloudflare R2, so the server needs no disk of its own for them.',
      },
      {
        label: 'improved',
        title: 'Three types of API token',
        description:
          'Public tokens are for websites, Preview tokens for drafts and the Visual Editor, and Management tokens for the CLI and CI. Tokens from a Firebase install are not carried over: create new ones in Space Settings → Tokens.',
      },
      {
        label: 'improved',
        title: 'A new CLI version',
        description:
          'Upgrade to `@localess/cli` 5 and log in with a Management token, as version 4 does not work with this release. `--dry-run` now sends nothing, and `translation pull` always saves the stored values. The options `--raw`, `--draft`, `delete-missing-value` and `schema push --delete` are gone.',
      },
      {
        label: 'improved',
        title: 'Imports and exports in the background',
        description:
          'Translations and schemas are imported and exported as tasks. You can keep working, follow the progress on the page, and get a notification when the task ends.',
      },
      {
        label: 'improved',
        title: 'Simpler sign-in',
        description:
          'Sign-in is by email and password; Google and Microsoft sign-in were removed. A password someone else chose for you must be changed the first time you sign in.',
      },
    ],
  },
];
