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
    version: '5.3.0',
    date: '2026-12-30',
    description: 'Importing, exporting and translating texts now happen right in the dialog, and your website shows every change at once.',
    items: [
      {
        label: 'new',
        title: 'Import and export translations as JSON',
        description:
          'Export one language as a JSON file, with the keys that still need a text if you like. Import shows what will change before anything is saved. For files over 5 MB, use the CLI.',
      },
      {
        label: 'improved',
        title: 'Translate Locale',
        description:
          'You see the progress while it runs, and you can cancel it. What is already translated stays saved. Keep the tab open until it is done.',
      },
      {
        label: 'new',
        title: 'A warning for changed placeholders',
        description:
          'When a translation has other placeholders than the original, such as {{name}}, you see it while you type, when you import, and after Translate Locale.',
      },
      {
        label: 'fixed',
        title: 'Pages show changes at once',
        description:
          'When you publish a page, move it or change an image, the pages that use it on your website now show the change too, usually within a minute.',
      },
      {
        label: 'new',
        title: 'Send a webhook again',
        description: 'After you fix the receiver of a webhook, send a past event again from the log of the webhook.',
      },
      {
        label: 'improved',
        title: 'Easier editing',
        description:
          'A click on an error takes you to its field, menus stay open while others work in the same list, files and folders can have names of 1 to 250 characters, and grey text is easier to read.',
      },
      {
        label: 'improved',
        title: 'Fewer things to look after',
        description:
          'The Tasks page, the zip exports and imports, and Regenerate Metadata are gone. To copy schemas to another space, use the CLI.',
      },
    ],
  },
  {
    version: '5.2.0',
    date: '2026-12-29',
    description:
      'You decide who may work in which space, with a role for each one. Some roles can do less than before, so admins should check Admin → Users after the update.',
    items: [
      {
        label: 'new',
        title: 'Roles for each space',
        description:
          'Give someone a role in a single space, in all of them, or both: the higher one applies. People no longer see the spaces they have no role in. Find it in Space Settings → Members and in Admin → Users.',
      },
      {
        label: 'new',
        title: 'Space Admin',
        description:
          'A Space Admin manages the settings, members, locales, tokens and webhooks of a space without being an admin of everything. Developers no longer manage these.',
      },
      {
        label: 'improved',
        title: 'Clearer roles',
        description:
          'The Translator role is gone: translators are now viewers until an admin makes them editors. Importing and exporting translations is for developers, and viewers can open documents, translations and assets without changing them.',
      },
      {
        label: 'improved',
        title: 'Preview links for editors',
        description:
          'Editors can now open Links, Draft JSON and Published JSON. These links stop working within the hour, so open them again from the app instead of saving them.',
      },
      {
        label: 'improved',
        title: 'Tokens and webhooks',
        description:
          'Access Tokens shows who created each token, and webhooks have moved to Space Settings. A new space starts without tokens: create one when you connect a website.',
      },
    ],
  },
  {
    version: '5.1.0',
    date: '2026-12-28',
    description: 'You decide when to reload after an update, and Localess is easier to run on Google Cloud, AWS and Cloudflare.',
    items: [
      {
        label: 'improved',
        title: 'Updates no longer interrupt your work',
        description:
          'After an update, Localess asks you to reload instead of reloading the page by itself. Save your work first, or choose Later.',
      },
      {
        label: 'improved',
        title: 'A warning before you lose changes',
        description: 'With unsaved changes in a document or a schema, your browser now asks before you reload the page or close the tab.',
      },
      {
        label: 'new',
        title: 'Guides for Google Cloud, AWS and Cloudflare',
        description:
          'The documentation shows how to set up Localess on each of them, with the database, the file storage and the limits to know about. On Google Cloud Run, a new setting allows files over 32 MiB.',
      },
      {
        label: 'improved',
        title: 'Tabs you are not using disconnect',
        description:
          'A tab that is hidden for 5 minutes, or open but unused for 30, stops its live updates and catches up when you return. A server that runs only on request can then stop, so you do not pay for idle time.',
      },
      {
        label: 'fixed',
        title: 'Faster server restarts',
        description: 'Open tabs no longer hold up the server when it stops for an update.',
      },
    ],
  },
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
