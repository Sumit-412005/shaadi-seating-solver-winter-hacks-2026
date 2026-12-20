/** Stands in for Cognito when the app is developed with the local backend (`npm run dev:backend`). */
export const createLocalAuth = (token) => ({
  restore: async () => ({ email: 'local development' }),
  getAccessToken: async () => token,
  signIn: async () => 'DONE',
  setNewPassword: async () => 'DONE',
  signOut: async () => {},
});
