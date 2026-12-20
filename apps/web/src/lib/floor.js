/** Positions of the seats around a table, in a square of 100 by 100. */

const CENTRE = 50;
const RING = 40;
/** Half of the width and of the height of the line on which the seats of a long table are. */
const LONG = { x: 41, y: 27 };

const onRing = (i, seats) => {
  const angle = (2 * Math.PI * i) / seats - Math.PI / 2;
  return { x: CENTRE + RING * Math.cos(angle), y: CENTRE + RING * Math.sin(angle) };
};

/** Walks along the edge, from the middle of the upper side, clockwise. */
function onRectangle(i, seats) {
  const { x: w, y: h } = LONG;
  const sides = [[w, 1, 0], [2 * h, 0, 1], [2 * w, -1, 0], [2 * h, 0, -1], [w, 1, 0]];
  let rest = (i / seats) * (4 * w + 4 * h);
  let [x, y] = [CENTRE, CENTRE - h];
  for (const [length, dx, dy] of sides) {
    const step = Math.min(rest, length);
    x += dx * step;
    y += dy * step;
    rest -= step;
  }
  return { x, y };
}

/**
 * @param {string} shape  `TABLE_SHAPE` value.
 * @param {number} seats
 * @returns {Array<{ x: number, y: number }>} Seat 1 comes first, at the top. Neighbours in the list are neighbours at the table.
 */
export const seatPositions = (shape, seats) => Array.from({ length: seats }, (_, i) => (shape === 'ROUND' ? onRing(i, seats) : onRectangle(i, seats)));

/** Radius of a seat, so that the seats of a large table do not overlap. */
export const seatRadius = (seats) => Math.min(8.2, (Math.PI * RING) / seats - 0.8);
