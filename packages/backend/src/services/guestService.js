import { RSVP_STATUS, validateBatchRsvpUpdates } from '@shaadi/domain';
import { GUEST_KIND } from '../validation/entityKinds.js';
import { assertNoIssues, isObject, unknownFieldIssues } from '../validation/fields.js';
import { assertBelowLimit, entityChanges, matchesText, newEntity, requireEntity } from './entities.js';
import { readGuestsAtVersion } from './guestVersions.js';

/** Value of the `familyId` filter for guests without a family. */
const NO_FAMILY = 'none';

/** @returns {Array<{ guestId: string, rsvpStatus: string, version: number }>} */
function parseRsvpBatch(input) {
  const { updates } = input;
  assertNoIssues('The RSVP update is not valid.', [
    ...unknownFieldIssues(input, ['updates']),
    ...(Array.isArray(updates) ? updates.flatMap((update, i) => (isObject(update) ? unknownFieldIssues(update, ['guestId', 'rsvpStatus', 'version'], `updates[${i}].`) : [])) : []),
    ...validateBatchRsvpUpdates(updates).errors,
  ]);
  return updates;
}

/**
 * Guests and their RSVP status (`FR-02`, `FR-16`).
 * @param {import('./index.js').ServiceContext} context
 */
export function createGuestService({ repositories, access, history, now, newId }) {
  const { guests, plans } = repositories;

  /**
   * What the new RSVP status of some guests means for the active plan: the seats it still holds for guests
   * who do not come, and the guests it does not seat yet.
   * @param {string|null} activePlanId
   * @param {Array<object>} assignments  Seats of that plan.
   * @param {Array<object>} changedGuests
   */
  function impactOnActivePlan(activePlanId, assignments, changedGuests) {
    const seatOf = new Map(assignments.map((assignment) => [assignment.guestId, assignment]));
    const isComing = (guest) => guest.rsvpStatus === RSVP_STATUS.CONFIRMED;
    const seatsToRelease = changedGuests
      .filter((guest) => !isComing(guest) && seatOf.has(guest.id))
      .map(({ id }) => ({ guestId: id, tableId: seatOf.get(id).tableId, seatNumber: seatOf.get(id).seatNumber }));
    const guestsToSeat = activePlanId ? changedGuests.filter((guest) => isComing(guest) && !seatOf.has(guest.id)).map((guest) => guest.id) : [];
    return { activePlanId, seatsToRelease, guestsToSeat, needsReoptimization: seatsToRelease.length + guestsToSeat.length > 0 };
  }

  return {
    /**
     * @param {{ rsvpStatus?: string, familyId?: string, requiresWheelchair?: boolean, requiresWarmSeating?: boolean, search?: string }} filters
     *   `familyId: 'none'` finds guests without a family.
     */
    async list(caller, eventId, { rsvpStatus, familyId, requiresWheelchair, requiresWarmSeating, search }) {
      await access.requireEvent(caller, eventId);
      return (await guests.listAll(eventId)).filter(
        (guest) =>
          (!rsvpStatus || guest.rsvpStatus === rsvpStatus) &&
          (!familyId || (guest.familyId ?? NO_FAMILY) === familyId) &&
          (requiresWheelchair === undefined || guest.requiresWheelchair === requiresWheelchair) &&
          (requiresWarmSeating === undefined || guest.requiresWarmSeating === requiresWarmSeating) &&
          (!search || matchesText(search, guest.firstName, guest.lastName)),
      );
    },

    async get(caller, eventId, guestId) {
      await access.requireEvent(caller, eventId);
      return requireEntity(GUEST_KIND, guests, eventId, guestId);
    },

    async create(caller, eventId, input) {
      await access.requireEvent(caller, eventId);
      const guest = newEntity(GUEST_KIND, input, { eventId, now: now(), newId });
      await assertBelowLimit(GUEST_KIND, guests, eventId);
      return guests.create(guest, { now: guest.createdAt });
    },

    async update(caller, eventId, guestId, input) {
      await access.requireEvent(caller, eventId);
      const guest = await requireEntity(GUEST_KIND, guests, eventId, guestId);
      const changes = entityChanges(GUEST_KIND, guest, input);
      if (Object.keys(changes).length === 0) return guest;
      const entry = changes.rsvpStatus ? history.rsvpUpdated(caller, eventId, [{ guest, rsvpStatus: changes.rsvpStatus }]) : null;
      return guests.update(guest, changes, { now: now(), history: entry });
    },

    /** Delete a guest together with all relationships of the guest. */
    async remove(caller, eventId, guestId) {
      await access.requireEvent(caller, eventId);
      await guests.remove(eventId, guestId, { now: now() });
    },

    /**
     * The atomic RSVP batch (`FR-16`, `AC-07`): either all updates apply or none does.
     * @returns {Promise<{ guests: Array<object>, impact: object }>}
     */
    async updateRsvpBatch(caller, eventId, input) {
      const { activePlanId } = await access.requireEvent(caller, eventId);
      const entries = parseRsvpBatch(input);
      // Everything is read before the change: if a read failed after it, the answer would be an error although the RSVPs were updated.
      const [stored, activeAssignments] = await Promise.all([
        readGuestsAtVersion(guests, eventId, entries, 'so no RSVP was updated'),
        activePlanId ? plans.getAssignments(activePlanId) : [],
      ]);
      const updates = stored.map((guest, i) => ({ guest, rsvpStatus: entries[i].rsvpStatus }));
      const changes = updates.filter(({ guest, rsvpStatus }) => guest.rsvpStatus !== rsvpStatus);
      const updated =
        changes.length === 0 ? stored : await guests.updateRsvpBatch(eventId, updates, { now: now(), history: history.rsvpUpdated(caller, eventId, changes) });
      return { guests: updated, impact: impactOnActivePlan(activePlanId, activeAssignments, updated) };
    },
  };
}
