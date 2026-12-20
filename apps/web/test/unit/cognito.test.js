import { Amplify } from 'aws-amplify';
import * as amplifyAuth from 'aws-amplify/auth';
import { beforeEach, expect, test, vi } from 'vitest';
import { createCognitoAuth } from '../../src/auth/cognito.js';

vi.mock('aws-amplify', () => ({ Amplify: { configure: vi.fn() } }));
vi.mock('aws-amplify/auth', () => ({ signIn: vi.fn(), confirmSignIn: vi.fn(), signOut: vi.fn(), fetchAuthSession: vi.fn() }));

let auth;
beforeEach(() => {
  vi.resetAllMocks();
  auth = createCognitoAuth({ userPoolId: 'ap-south-1_x', userPoolClientId: 'client' });
});
const failure = (name, message = name) => Object.assign(new Error(message), { name });

test('it uses the pool with SRP, so the password stays in the browser', async () => {
  expect(Amplify.configure).toHaveBeenCalledWith({ Auth: { Cognito: { userPoolId: 'ap-south-1_x', userPoolClientId: 'client', loginWith: { email: true } } } });
  amplifyAuth.signIn.mockResolvedValue({ isSignedIn: true, nextStep: { signInStep: 'DONE' } });
  expect(await auth.signIn(' a@example.com ', 'secret')).toBe('DONE');
  expect(amplifyAuth.signIn).toHaveBeenCalledWith({ username: 'a@example.com', password: 'secret', options: { authFlowType: 'USER_SRP_AUTH' } });
});

test('a temporary password needs a new one', async () => {
  amplifyAuth.signIn.mockResolvedValue({ isSignedIn: false, nextStep: { signInStep: 'CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED' } });
  expect(await auth.signIn('a@example.com', 'x')).toBe('NEW_PASSWORD_REQUIRED');
  amplifyAuth.confirmSignIn.mockRejectedValueOnce(failure('InvalidPasswordException')).mockResolvedValueOnce({ isSignedIn: true, nextStep: {} });
  await expect(auth.setNewPassword('short')).rejects.toThrow(/at least 12 characters/);
  expect(await auth.setNewPassword('long enough 1A')).toBe('DONE');
});

test('an unknown address and a wrong password get the same message', async () => {
  for (const name of ['NotAuthorizedException', 'UserNotFoundException']) {
    amplifyAuth.signIn.mockRejectedValueOnce(failure(name));
    await expect(auth.signIn('a@example.com', 'x')).rejects.toThrow('The email address or the password is not correct.');
  }
  amplifyAuth.signIn.mockRejectedValueOnce(failure('NotAuthorizedException', 'Password attempts exceeded'));
  await expect(auth.signIn('a@example.com', 'x')).rejects.toThrow(/Too many failed attempts/);
  amplifyAuth.signIn.mockRejectedValueOnce(failure('SomethingInternal', 'internal detail'));
  await expect(auth.signIn('a@example.com', 'x')).rejects.toThrow('Signing in did not work. Try again.');
});

test('an old session does not block a new sign-in', async () => {
  amplifyAuth.signIn.mockRejectedValueOnce(failure('UserAlreadyAuthenticatedException')).mockResolvedValueOnce({ isSignedIn: true, nextStep: {} });
  expect(await auth.signIn('a@example.com', 'x')).toBe('DONE');
  expect(amplifyAuth.signOut).toHaveBeenCalledOnce();
});

test('the API gets the access token, and nobody is signed in without tokens', async () => {
  amplifyAuth.fetchAuthSession.mockResolvedValueOnce({ tokens: { accessToken: { toString: () => 'access' }, idToken: { payload: { email: 'a@example.com' } } } });
  expect(await auth.getAccessToken({ forceRefresh: true })).toBe('access');
  expect(amplifyAuth.fetchAuthSession).toHaveBeenCalledWith({ forceRefresh: true });
  amplifyAuth.fetchAuthSession.mockResolvedValue({});
  expect(await auth.getAccessToken()).toBeNull();
  expect(await auth.restore()).toBeNull();
});
