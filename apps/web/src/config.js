/** Settings of the web app, from the environment of its build. They are public (see `.env.example`). */
export const config = Object.freeze({
  apiUrl: import.meta.env.VITE_API_URL ?? '',
  region: import.meta.env.VITE_AWS_REGION ?? '',
  userPoolId: import.meta.env.VITE_USER_POOL_ID ?? '',
  userPoolClientId: import.meta.env.VITE_USER_POOL_CLIENT_ID ?? '',
  /** For the local backend. `import.meta.env.DEV` is `false` in a build, so the build does not contain the token. */
  localToken: import.meta.env.DEV ? (import.meta.env.VITE_LOCAL_TOKEN ?? '') : '',
});
