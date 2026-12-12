import { assetFilesPrefix } from '../../../shared/data-rules/storage-deletions.js';

/**
 * Files are stored under `spaces/{s}/assets/{id}/`: the upload by its `original_name`, and the two images the platform
 * generates from it in `renditions/` (`thumbnail.webp`, `preview.webp`). They can be deleted at any time: they are
 * generated again on the next request. Transforms of the CDN API are never stored (`AssetDeliveryService.render`).
 */
export { assetFilesPrefix as assetPrefix } from '../../../shared/data-rules/storage-deletions.js';
export { assetOriginalKey as originalKey } from '../../../shared/utils/asset-files.js';

/** The platform thumbnail (`GET /api/app/…/assets/:id/thumbnail`); no transform name starts with `thumbnail` or `preview`. */
export const thumbnailKey = (spaceId: string, assetId: string): string => `${assetFilesPrefix(spaceId, assetId)}renditions/thumbnail.webp`;

/** The platform preview (`GET /api/app/…/assets/:id/preview`), beside the thumbnail. */
export const previewKey = (spaceId: string, assetId: string): string => `${assetFilesPrefix(spaceId, assetId)}renditions/preview.webp`;
