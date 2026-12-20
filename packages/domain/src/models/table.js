import { ID_PREFIX, SLOT_TYPE, TABLE_SHAPE, TABLE_ZONE } from '../enums.js';
import { generateId } from '../ids.js';

/**
 * @typedef {Object} Table
 * @property {string} id
 * @property {string} eventId
 * @property {string} label
 * @property {number} capacity
 * @property {number} wheelchairSlots
 * @property {'WARM'|'NEUTRAL'|'DRAFT_PRONE'} zone
 * @property {'ROUND'|'RECTANGLE'|'HEAD'} shape
 * @property {number|null} positionX
 * @property {number|null} positionY
 * @property {string|null} externalId
 * @property {number} version
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/**
 * Derive slot type from 1-based seat number and table wheelchair slot count (`HC-07`).
 * @param {number} seatNumber
 * @param {number} wheelchairSlots
 * @returns {'WHEELCHAIR'|'STANDARD'}
 */
export function deriveSlotType(seatNumber, wheelchairSlots) {
  return seatNumber <= wheelchairSlots ? SLOT_TYPE.WHEELCHAIR : SLOT_TYPE.STANDARD;
}

/**
 * Return the ordered list of seat slot descriptors (`1..capacity`) for a table.
 * @param {{ capacity: number, wheelchairSlots: number }} table
 * @returns {Array<{ seatNumber: number, slotType: 'WHEELCHAIR'|'STANDARD' }>}
 */
export function getTableSeatSlots(table) {
  const slots = [];
  for (let seatNumber = 1; seatNumber <= table.capacity; seatNumber++) {
    slots.push({
      seatNumber,
      slotType: deriveSlotType(seatNumber, table.wheelchairSlots),
    });
  }
  return slots;
}

/**
 * Create a Table entity with canonical defaults.
 * @param {Partial<Table> & { eventId: string, label: string }} input
 * @returns {Table}
 */
export function createTable(input) {
  const now = input.createdAt ?? new Date().toISOString();
  return {
    id: input.id ?? generateId(ID_PREFIX.TABLE),
    eventId: input.eventId,
    label: input.label,
    capacity: input.capacity ?? 10,
    wheelchairSlots: input.wheelchairSlots ?? 0,
    zone: input.zone ?? TABLE_ZONE.NEUTRAL,
    shape: input.shape ?? TABLE_SHAPE.ROUND,
    positionX: input.positionX ?? null,
    positionY: input.positionY ?? null,
    externalId: input.externalId ?? null,
    version: input.version ?? 1,
    createdAt: now,
    updatedAt: input.updatedAt ?? now,
  };
}
