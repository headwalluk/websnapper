import { readFileSync } from 'node:fs';

/** Reads the package version from package.json, one level above src/ and dist/. */
export function packageVersion(): string {
  const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
  return packageJson.version;
}
