import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import { App } from '../../src/App.jsx';
import { AuthProvider } from '../../src/auth/AuthContext.jsx';
import { NoticesProvider } from '../../src/state/Notices.jsx';

export const API_URL = 'https://api.example.com/api/v1';
export const USER = { email: 'planner@example.com', password: 'Correct-password-1' };

const json = (status, body) => new Response(body === null ? null : JSON.stringify(body), { status });

/**
 * Connects `fetch` to the backend of a test world, so that the app gets real answers of the real backend
 * code. Only the network and API Gateway are replaced.
 * @param {Awaited<ReturnType<typeof import('../../../../packages/backend/test/helpers/backend.js').createWorld>>} world
 * @returns {{ calls: Array<{ method: string, path: string, status: number }>, answer: (pattern: RegExp, reply: (next: () => Promise<Response>) => any) => void }}
 *   `answer` replaces the answers for matching requests ("POST /events/…"), for failures that the backend does not have by itself.
 */
export function connect(world) {
  const calls = [];
  const replies = [];
  vi.stubGlobal('fetch', async (address, { method, headers, body, signal }) => {
    signal?.throwIfAborted();
    const path = address.slice(API_URL.length);
    const next = async () => {
      if (headers.authorization !== 'Bearer token-of-planner') return json(401, { message: 'Unauthorized' });
      const response = await world.call(method, path, body && JSON.parse(body));
      return json(response.status, response.body);
    };
    const replacement = replies.findLast(({ pattern }) => pattern.test(`${method} ${path}`));
    const response = await (replacement ? replacement.reply(next) : next());
    calls.push({ method, path, status: response.status });
    return response;
  });
  return { calls, answer: (pattern, reply) => replies.push({ pattern, reply }) };
}

export { json };

/** Stands for Cognito. The real sign-in is tested against AWS by `npm run e2e:web`. */
export function createTestAuth({ isSignedIn = true, needsNewPassword = false } = {}) {
  let session = isSignedIn ? 'token-of-planner' : null;
  return {
    restore: vi.fn(async () => (session ? { email: USER.email } : null)),
    getAccessToken: vi.fn(async () => session),
    signIn: vi.fn(async (email, password) => {
      if (email !== USER.email || password !== USER.password) throw new Error('The email address or the password is not correct.');
      if (needsNewPassword) return 'NEW_PASSWORD_REQUIRED';
      session = 'token-of-planner';
      return 'DONE';
    }),
    setNewPassword: vi.fn(async () => {
      session = 'token-of-planner';
      return 'DONE';
    }),
    signOut: vi.fn(async () => {
      session = null;
    }),
    /** The refresh token has been revoked. */
    end: () => {
      session = null;
    },
  };
}

/** @param {{ path?: string, auth?: ReturnType<typeof createTestAuth> }} [options] */
export function renderApp({ path = '/', auth = createTestAuth() } = {}) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider auth={auth} apiUrl={API_URL}>
        <NoticesProvider>
          <App />
        </NoticesProvider>
      </AuthProvider>
    </MemoryRouter>,
  );
  return { user: userEvent.setup(), auth };
}

export const heading = (name) => screen.findByRole('heading', { name, level: 1 });

/** The value of a number tile. */
export const tile = (label) => [...document.querySelectorAll('dl > div')].find((box) => box.querySelector('dt')?.textContent.trim() === label)?.querySelector('dd')?.textContent;
