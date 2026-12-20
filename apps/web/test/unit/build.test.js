import { globSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { contentSecurityPolicy } from '../../vite.config.js';

const WEB = 'apps/web';

test('the page may talk only to the API and to Cognito, and runs only its own scripts', () => {
  const policy = contentSecurityPolicy({ VITE_API_URL: 'https://api.example.com/api/v1', VITE_AWS_REGION: 'ap-south-1' });
  expect(policy).toContain('connect-src https://api.example.com https://cognito-idp.ap-south-1.amazonaws.com;');
  expect(policy).toContain("script-src 'self';");
  expect(policy).not.toMatch(/unsafe|\*/);
});

test('every package that the app imports is declared, and nothing else', () => {
  const { dependencies } = JSON.parse(readFileSync(`${WEB}/package.json`, 'utf8'));
  const imported = new Set();
  for (const file of globSync('src/**/*.{js,jsx,css}', { cwd: WEB })) {
    for (const [, source] of readFileSync(`${WEB}/${file}`, 'utf8').matchAll(/(?:from\s+|^@?import\s+)['"]([^.'"][^'"]*)['"]/gm)) imported.add(source.split('/').slice(0, source.startsWith('@') ? 2 : 1).join('/'));
  }
  // Tailwind is a build tool: the style sheet imports it, and the built page does not need it.
  imported.delete('tailwindcss');
  expect([...imported].sort()).toEqual(Object.keys(dependencies).sort());
});
