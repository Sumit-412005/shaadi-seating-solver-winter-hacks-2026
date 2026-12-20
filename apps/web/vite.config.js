import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

const REQUIRED = ['VITE_API_URL', 'VITE_AWS_REGION', 'VITE_USER_POOL_ID', 'VITE_USER_POOL_CLIENT_ID'];

/**
 * The content security policy of the built page. The browser runs only the scripts of this site, and they
 * can send data only to the API and to Cognito. That matters because the sign-in is kept in the browser.
 * @param {Record<string, string>} env
 */
export const contentSecurityPolicy = (env) =>
  [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "font-src 'self'",
    "img-src 'self' data:",
    `connect-src ${new URL(env.VITE_API_URL).origin} https://cognito-idp.${env.VITE_AWS_REGION}.amazonaws.com`,
    "base-uri 'none'",
    "form-action 'self'",
  ].join('; ');

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, import.meta.dirname, 'VITE_');
  if (command === 'build') {
    const missing = REQUIRED.filter((name) => !env[name]);
    if (missing.length > 0) throw new Error(`The web app needs ${missing.join(', ')}. Run "npm run web:env" first.`);
  }
  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'content-security-policy',
        apply: 'build',
        transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: contentSecurityPolicy(env) }, injectTo: 'head-prepend' }],
      },
    ],
    // The backend allows exactly this origin, so another port would not work.
    server: { port: 5173, strictPort: true },
    preview: { port: 5173, strictPort: true },
    build: {
      target: 'es2022',
      // Small fonts must stay files: the policy above allows no "data:" fonts.
      assetsInlineLimit: 0,
      rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'react', test: /node_modules[\\/](react|react-dom|react-router|scheduler)[\\/]/ }, { name: 'auth', test: /node_modules[\\/](aws-amplify|@aws-amplify|@aws-crypto|@smithy|rxjs)[\\/]/ }] } } },
    },
  };
});
