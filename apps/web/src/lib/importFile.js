import { ID_PREFIX, encodeCrockfordBase32, sha256Bytes } from '@shaadi/domain';

const SECTIONS = ['families', 'tables', 'guests', 'relationships'];

/**
 * Reads an import file (`FR-15`). The backend checks its rows.
 *
 * The ID of the import comes from its content unless the file has one, so that a second upload of the same
 * file continues the first import and creates nothing twice.
 * @param {string} text
 * @param {string} eventId
 * @returns {object} Body of `POST /import`.
 */
export function readImportFile(text, eventId) {
  let document;
  try {
    document = JSON.parse(text);
  } catch {
    throw new Error('This file is not valid JSON.');
  }
  if (!document || !SECTIONS.some((name) => Array.isArray(document[name]))) throw new Error(`The file needs at least one of these lists: ${SECTIONS.join(', ')}.`);
  return { importId: `${ID_PREFIX.IMPORT}_${encodeCrockfordBase32(sha256Bytes(`${eventId}|FILE|${text}`), 26)}`, ...document };
}
