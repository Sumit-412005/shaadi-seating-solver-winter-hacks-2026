import { count } from './format.js';

/**
 * What the planner should do next, from the numbers of the backend. It never calls a plan valid: for a plan
 * that is older than the event data, only a new check by the backend can say that.
 * @param {{ summary: object, plan: object|null, view: import('./seating.js').SeatingView }} data
 * @returns {{ kind: 'ADD_GUESTS'|'ADD_TABLES'|'OPTIMIZE'|'REOPTIMIZE'|'NONE', title: string, text: string }}
 */
export function nextStepOf({ summary, plan, view }) {
  if (summary.guests.totalGuests === 0) return { kind: 'ADD_GUESTS', title: 'Add the guests', text: 'Import your guest list, or load the sample wedding with 400 confirmed guests.' };
  if (summary.tables.totalTables === 0) return { kind: 'ADD_TABLES', title: 'Add the tables', text: 'The optimizer needs tables with their seats and zones.' };
  if (!plan) return { kind: 'OPTIMIZE', title: 'No seating plan yet', text: `${count(summary.guests.confirmedCount, 'confirmed guest')} can be seated at ${count(summary.tables.totalTables, 'table')}.` };
  if (!plan.isStale) return { kind: 'NONE', title: 'The seating plan is up to date', text: 'It was verified with the current guests and tables.' };
  const [unseated, released] = [view.unseatedGuests.length, view.seatsToRelease.length];
  const changes = [unseated > 0 && `${count(unseated, 'confirmed guest')} ${unseated === 1 ? 'has' : 'have'} no seat`, released > 0 && `${count(released, 'seat')} ${released === 1 ? 'is' : 'are'} held for guests who are not coming`].filter(Boolean);
  return {
    kind: 'REOPTIMIZE',
    title: 'The plan is older than the guest list',
    text: changes.length > 0 ? `${changes.join(', and ')}. Re-optimize to update the plan.` : 'Guests, tables or relationships have changed since it was computed. Re-optimize to update the plan.',
  };
}
