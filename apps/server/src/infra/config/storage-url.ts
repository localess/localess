/** The bucket a LOCALESS_STORAGE_URL names. */
export type StorageLocation =
  | { type: 's3'; bucket: string; region: string | undefined }
  | { type: 'gcs'; bucket: string }
  | { type: 'r2'; bucket: string; endpoint: string };

const FORMS =
  's3://<bucket>?region=<region> (AWS S3), gs://<bucket> (Google Cloud Storage) or https://<account id>.r2.cloudflarestorage.com/<bucket> (Cloudflare R2)';
/** An account ID, then the jurisdiction of a bucket created in one (`eu`): such a bucket answers at that address only. */
const R2_HOST = /^[0-9a-f]{32}(\.[a-z]+)?\.r2\.cloudflarestorage\.com$/;

/**
 * LOCALESS_STORAGE_URL as the bucket it names; a string is why it's refused, without the URL itself: somebody may have
 * put a key in it.
 */
export function parseStorageUrl(value: string): StorageLocation | string {
  const url = URL.canParse(value) ? new URL(value) : undefined;
  if (!url) return `LOCALESS_STORAGE_URL must be ${FORMS}.`;
  if (url.username || url.password) {
    return 'LOCALESS_STORAGE_URL must not hold credentials: AWS and Google find theirs, R2 takes LOCALESS_R2_ACCESS_KEY_ID and LOCALESS_R2_SECRET_ACCESS_KEY.';
  }
  const path = url.pathname.replace(/^\/|\/$/g, '');
  const parameters = [...url.searchParams.keys()];
  const unknown = parameters.filter(it => url.protocol !== 's3:' || it !== 'region');
  if (unknown.length || url.hash)
    return `LOCALESS_STORAGE_URL has parts it doesn't take (${unknown.join(', ') || '#'}): it must be ${FORMS}.`;

  if (url.protocol === 's3:' || url.protocol === 'gs:') {
    if (!url.host || url.port) return `LOCALESS_STORAGE_URL must be ${FORMS}.`;
    if (path) return 'LOCALESS_STORAGE_URL must name a bucket alone: a folder inside it is not supported, use one bucket per install.';
    if (url.protocol === 'gs:') return { type: 'gcs', bucket: url.host };
    return { type: 's3', bucket: url.host, region: url.searchParams.get('region') || undefined };
  }
  if (url.protocol === 'https:' && R2_HOST.test(url.host)) {
    if (!path) return 'LOCALESS_STORAGE_URL has no bucket: add it at the end, https://<account id>.r2.cloudflarestorage.com/<bucket>.';
    if (path.includes('/')) {
      return 'LOCALESS_STORAGE_URL must name a bucket alone: a folder inside it is not supported, use one bucket per install.';
    }
    return { type: 'r2', bucket: path, endpoint: url.origin };
  }
  return `LOCALESS_STORAGE_URL must be ${FORMS}.`;
}

/** Variables of the same service's name that Kubernetes adds to every container (`LOCALESS_STORAGE_PORT_80_TCP`). */
const KUBERNETES = /^LOCALESS_STORAGE_(SERVICE_|PORT)/;

/**
 * Set variables that look like storage settings and are none. Ignoring one would store the files on the local disk
 * without a word, and a container without a lasting disk loses them at its next start.
 */
export function unknownStorageVariables(env: NodeJS.ProcessEnv): string[] {
  return Object.keys(env).filter(
    it =>
      it.startsWith('LOCALESS_STORAGE') &&
      env[it] &&
      !['LOCALESS_STORAGE_URL', 'LOCALESS_STORAGE_DIR'].includes(it) &&
      !KUBERNETES.test(it),
  );
}
