import { describe } from 'vitest';
import { createInMemoryTable } from '../../src/index.js';
import { defineEventContract } from './eventContract.js';
import { definePlanContract } from './planContract.js';
import { defineSeatingInputContract } from './seatingInputContract.js';
import { defineTableContract } from './tableContract.js';

describe('in-memory table', () => {
  describe('table', () => defineTableContract(createInMemoryTable));
  describe('events', () => defineEventContract(createInMemoryTable));
  describe('seating input', () => defineSeatingInputContract(createInMemoryTable));
  describe('plans', () => definePlanContract(createInMemoryTable));
});
