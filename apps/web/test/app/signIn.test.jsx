import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, test } from 'vitest';
import { createWorld } from '../../../../packages/backend/test/helpers/backend.js';
import { USER, connect, createTestAuth, heading, json, renderApp } from '../helpers/app.jsx';

let world;
let server;
beforeEach(async () => {
  world = await createWorld();
  server = connect(world);
});

async function fillIn(user, { email = USER.email, password = USER.password } = {}) {
  await user.type(await screen.findByLabelText('Email address'), email);
  await user.type(screen.getByLabelText('Password'), password);
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
}

describe('signing in', () => {
  test('a page behind the sign-in asks for it, calls nothing, and opens afterwards', async () => {
    const { user } = renderApp({ path: `${world.event}/guests`, auth: createTestAuth({ isSignedIn: false }) });
    await heading('Sign in');
    expect(server.calls).toEqual([]);
    await fillIn(user);
    await heading('Guests');
  });

  test('a stored session goes straight to the events', async () => {
    renderApp();
    await heading('Your events');
    expect(await screen.findByRole('link', { name: /Winter wedding/ })).toHaveAttribute('href', world.event);
  });

  test('a wrong password gives a message and keeps the address', async () => {
    const { user } = renderApp({ auth: createTestAuth({ isSignedIn: false }) });
    await fillIn(user, { password: 'wrong' });
    expect(await screen.findByRole('alert')).toHaveTextContent('The email address or the password is not correct.');
    expect(screen.getByLabelText('Email address')).toHaveValue(USER.email);
  });

  test('a temporary password has to be replaced, twice the same', async () => {
    const { user, auth } = renderApp({ auth: createTestAuth({ isSignedIn: false, needsNewPassword: true }) });
    await fillIn(user);
    await heading('Choose your password');
    await user.type(screen.getByLabelText(/^New password/), 'A-new-password-1');
    await user.type(screen.getByLabelText('Repeat the new password'), 'Another-password-1');
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The two passwords are different.');
    expect(auth.setNewPassword).not.toHaveBeenCalled();
    await user.clear(screen.getByLabelText('Repeat the new password'));
    await user.type(screen.getByLabelText('Repeat the new password'), 'A-new-password-1');
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));
    await heading('Your events');
    expect(auth.setNewPassword).toHaveBeenCalledExactlyOnceWith('A-new-password-1');
  });

  test('signing out ends the session and leaves the event', async () => {
    const { user, auth } = renderApp({ path: world.event });
    await heading('Winter wedding');
    await user.click(screen.getAllByRole('button', { name: 'Sign out' })[0]);
    await heading('Sign in');
    expect(auth.signOut).toHaveBeenCalledOnce();
    expect(screen.queryByText(/session has ended/)).not.toBeInTheDocument();
  });
});

describe('the end of a session', () => {
  test('leads to the sign-in with an explanation, and back to the same page', async () => {
    const { user, auth } = renderApp({ path: `${world.event}/guests` });
    await heading('Guests');
    auth.end();
    await user.click(screen.getAllByRole('link', { name: 'History' })[0]);
    expect(await screen.findByText('Your session has ended. Sign in again to continue.')).toBeInTheDocument();
    await fillIn(user);
    await heading('History');
  });

  test('a token that the API refuses twice ends the session too', async () => {
    server.answer(/./, async () => json(401, { message: 'Unauthorized' }));
    const { auth } = renderApp();
    await heading('Sign in');
    expect(auth.getAccessToken).toHaveBeenCalledWith({ forceRefresh: true });
    expect(auth.signOut).toHaveBeenCalledOnce();
  });

  test('a session that cannot be restored leads to the sign-in', async () => {
    const auth = createTestAuth();
    auth.restore.mockRejectedValue(new Error('offline'));
    renderApp({ auth });
    expect(await screen.findByText(/could not be restored/)).toBeInTheDocument();
  });
});
