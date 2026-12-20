import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, beforeEach, expect, vi } from 'vitest';

// The app asks for a job every 1.5 seconds, as in production.
configure({ asyncUtilTimeout: 10_000 });

// jsdom knows the dialog element, but not how to open it.
HTMLDialogElement.prototype.showModal ??= function showModal() {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function close() {
  this.open = false;
};
Element.prototype.scrollIntoView ??= () => {};

// React reports mistakes there, for example two entries of a list with the same key.
beforeEach(() => {
  vi.spyOn(console, 'error');
});

afterEach(() => {
  cleanup();
  const reported = vi.mocked(console.error).mock.calls.map((call) => call.join(' '));
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  expect(reported).toEqual([]);
});
