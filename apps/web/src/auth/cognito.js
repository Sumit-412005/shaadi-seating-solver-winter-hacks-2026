/**
 * Sign-in with the Cognito user pool of the backend.
 *
 * The browser proves that it knows the password (SRP) and never sends it. The client is public and has no
 * secret. The tokens are kept in the local storage of the browser, so that a reload or another tab stays
 * signed in; the library renews the access token with the refresh token.
 */
import { Amplify } from 'aws-amplify';
import { confirmSignIn, fetchAuthSession, signIn, signOut } from 'aws-amplify/auth';

export const SIGN_IN = Object.freeze({ DONE: 'DONE', NEW_PASSWORD_REQUIRED: 'NEW_PASSWORD_REQUIRED' });

const TEXT = Object.freeze({
  NotAuthorizedException: 'The email address or the password is not correct.',
  UserNotFoundException: 'The email address or the password is not correct.',
  PasswordResetRequiredException: 'This password has to be reset. Ask the administrator of the event.',
  UserNotConfirmedException: 'This account is not active yet. Ask the administrator of the event.',
  TooManyRequestsException: 'Too many attempts. Wait a moment and try again.',
  LimitExceededException: 'Too many attempts. Wait a moment and try again.',
  InvalidPasswordException: 'The new password needs at least 12 characters, with upper-case and lower-case letters and a number.',
  NetworkError: 'The sign-in service cannot be reached. Check your connection.',
});

export class SignInError extends Error {}

function explain(error) {
  // Cognito uses the same error for a wrong password and for too many attempts.
  if (/attempts exceeded/i.test(error?.message ?? '')) return new SignInError('Too many failed attempts. Wait a few minutes and try again.', { cause: error });
  return new SignInError(TEXT[error?.name] ?? 'Signing in did not work. Try again.', { cause: error });
}

function outcomeOf({ isSignedIn, nextStep }) {
  if (isSignedIn) return SIGN_IN.DONE;
  if (nextStep.signInStep === 'CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED') return SIGN_IN.NEW_PASSWORD_REQUIRED;
  throw new SignInError('This account needs a sign-in step that the app does not support.');
}

/** @param {{ userPoolId: string, userPoolClientId: string }} settings */
export function createCognitoAuth({ userPoolId, userPoolClientId }) {
  Amplify.configure({ Auth: { Cognito: { userPoolId, userPoolClientId, loginWith: { email: true } } } });

  return {
    /** @returns {Promise<{ email: string }|null>} `null` without a valid session. */
    async restore() {
      const { tokens } = await fetchAuthSession();
      return tokens ? { email: String(tokens.idToken?.payload.email ?? '') } : null;
    },

    /** @returns {Promise<string|null>} A token that is still valid, or `null` when the session has ended. */
    async getAccessToken({ forceRefresh = false } = {}) {
      const { tokens } = await fetchAuthSession({ forceRefresh });
      return tokens?.accessToken.toString() ?? null;
    },

    /** @returns {Promise<string>} `SIGN_IN` value. */
    async signIn(email, password) {
      const input = { username: email.trim(), password, options: { authFlowType: 'USER_SRP_AUTH' } };
      try {
        return outcomeOf(await signIn(input));
      } catch (error) {
        if (error instanceof SignInError) throw error;
        if (error?.name !== 'UserAlreadyAuthenticatedException') throw explain(error);
      }
      // An old session is still stored. Nobody can sign in over it.
      await signOut();
      return outcomeOf(await signIn(input).catch((error) => Promise.reject(explain(error))));
    },

    /** The first sign-in of an account that the administrator has created. */
    async setNewPassword(password) {
      return outcomeOf(await confirmSignIn({ challengeResponse: password }).catch((error) => Promise.reject(explain(error))));
    },

    /** Ends the session here and revokes its refresh token. */
    signOut: () => signOut(),
  };
}
