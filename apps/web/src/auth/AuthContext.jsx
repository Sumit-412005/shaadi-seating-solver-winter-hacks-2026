import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createApiClient } from '../api/client.js';
import { createSeatingApi } from '../api/seatingApi.js';

const AuthContext = createContext(null);

const SIGNED_OUT = Object.freeze({ status: 'SIGNED_OUT', user: null, notice: null });
const EXPIRED = Object.freeze({ ...SIGNED_OUT, notice: 'Your session has ended. Sign in again to continue.' });

/**
 * Who is signed in, and the API for this person.
 * @param {{ auth: ReturnType<typeof import('./cognito.js').createCognitoAuth>, apiUrl: string, children: import('react').ReactNode }} props
 */
export function AuthProvider({ auth, apiUrl, children }) {
  const [session, setSession] = useState({ status: 'RESTORING', user: null, notice: null });
  const isSignedIn = useRef(false);

  const begin = useCallback(async () => {
    const user = await auth.restore();
    isSignedIn.current = user !== null;
    setSession(user ? { status: 'SIGNED_IN', user, notice: null } : SIGNED_OUT);
  }, [auth]);

  useEffect(() => {
    begin().catch(() => setSession({ ...SIGNED_OUT, notice: 'Your session could not be restored. Check your connection, or sign in again.' }));
  }, [begin]);

  /** Several requests can find out at once that the session has ended. */
  const expire = useCallback(() => {
    if (!isSignedIn.current) return;
    isSignedIn.current = false;
    setSession(EXPIRED);
    auth.signOut().catch(() => {});
  }, [auth]);

  const api = useMemo(() => createSeatingApi(createApiClient({ baseUrl: apiUrl, getAccessToken: auth.getAccessToken, onSessionExpired: expire })), [apiUrl, auth, expire]);

  const value = useMemo(
    () => ({
      ...session,
      api,
      /** @returns {Promise<string>} `NEW_PASSWORD_REQUIRED`: call `setNewPassword` next. */
      async signIn(email, password) {
        const outcome = await auth.signIn(email, password);
        if (outcome === 'DONE') await begin();
        return outcome;
      },
      async setNewPassword(password) {
        const outcome = await auth.setNewPassword(password);
        if (outcome === 'DONE') await begin();
        return outcome;
      },
      async signOut() {
        isSignedIn.current = false;
        await auth.signOut().catch(() => {});
        setSession(SIGNED_OUT);
      },
    }),
    [session, api, auth, begin],
  );
  return <AuthContext value={value}>{children}</AuthContext>;
}

export const useAuth = () => useContext(AuthContext);

/** @returns {ReturnType<typeof createSeatingApi>} */
export const useApi = () => useContext(AuthContext).api;
