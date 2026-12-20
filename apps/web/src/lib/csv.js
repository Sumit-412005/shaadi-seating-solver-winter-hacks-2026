import { RSVP_LABEL, ZONE_LABEL } from './labels.js';
import { guestName, seatsOfTable } from './seating.js';

/** A text that a spreadsheet would run as a formula gets an apostrophe in front, because names are typed by people. */
const cell = (value) => {
  const text = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

const HEADER = ['Table', 'Zone', 'Seat', 'Seat type', 'Guest', 'Family', 'RSVP', 'Needs wheelchair seat', 'Needs warm table', 'Dietary notes', 'Locked'];
const yesNo = (value) => (value ? 'Yes' : 'No');

/**
 * The seating plan as a CSV file (`FR-14`).
 * @param {import('./seating.js').SeatingView} view
 * @returns {string}
 */
export function seatingPlanCsv(view) {
  const rows = view.sortedTables.flatMap((table) =>
    seatsOfTable(table, view)
      .filter(({ seat }) => seat)
      .map(({ seatNumber, slotType, seat, guest }) => [
        table.label,
        ZONE_LABEL[table.zone],
        seatNumber,
        slotType === 'WHEELCHAIR' ? 'Wheelchair' : 'Standard',
        guestName(guest),
        view.familyById.get(guest?.familyId)?.name ?? '',
        RSVP_LABEL[guest?.rsvpStatus] ?? '',
        yesNo(guest?.requiresWheelchair),
        yesNo(guest?.requiresWarmSeating),
        guest?.dietaryNotes ?? '',
        yesNo(seat.isLocked),
      ]),
  );
  return [HEADER, ...rows].map((row) => row.map(cell).join(',')).join('\r\n');
}

/** Lets the browser save a text as a file. The mark at the start tells Excel that it is UTF-8. */
export function downloadCsv(fileName, text) {
  const address = URL.createObjectURL(new Blob(['\uFEFF', text], { type: 'text/csv;charset=utf-8' }));
  Object.assign(document.createElement('a'), { href: address, download: fileName }).click();
  setTimeout(() => URL.revokeObjectURL(address), 1000);
}
