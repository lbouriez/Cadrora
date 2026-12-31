import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { app } from '../../../src/server/app';
import { APP_LOG_RETENTION_DAYS } from '../../../src/shared/schemas/maintenance';

const root = new URL('../../../docs/technical/', import.meta.url);
const inventory = readFileSync(new URL('routes.md', root), 'utf8');
const entries = inventory.split('\n').filter((line) => line.startsWith('| `'))
  .map((line) => line.slice(2, -2).split(' | '));
// Hono represents app.use() as ALL. Ignore only known middleware scopes,
// including the separate owner-only maintenance boundary.
const middleware = new Set(['/*', '*', '/api/v1/admin/*', '/api/v1/*', '/api/v1/admin/maintenance/*']);
const routes = new Set(app.routes
  .filter(({ method, path }) => method !== 'ALL' || !middleware.has(path))
  .map(({ method, path }) => method + ' ' + path));

describe('operator route inventory', () => {
  it('covers every registered method and path once, including private media and HTML aliases', () => {
    const documented = entries.map(([item]) => item.slice(1, -1));
    expect(documented).toContain('GET /api/v1/site');
    expect(documented.sort(), 'Update docs/technical/routes.md with the method, path, access and schema links')
      .toEqual([...routes].sort());
  });

  it('links to real local handlers and named Zod schemas', () => {
    const sources = new Map<string, string>();
    const source = (path: string) => {
      const contents = sources.get(path) ?? readFileSync(new URL(path, root), 'utf8');
      sources.set(path, contents);
      return contents;
    };
    for (const row of entries) {
      expect(row).toHaveLength(5);
      const [operation, access, request, response, handler] = row;
      expect(access).toMatch(/^(public|gallery|challenge|grant|admin|owner)$/u);
      const module = /^\[([\w/]+)\]\(\.\.\/\.\.\/src\/server\/routes\/\1\.ts\)$/u.exec(handler)?.[1];
      expect(module, operation).toBeTruthy();
      expect(source('../../src/server/routes/' + module + '.ts').length).toBeGreaterThan(0);
      for (const entry of [...request.split(', '), response]) {
        if (['—', 'bytes', 'HTML', 'XML', 'text', 'binary', 'redirect', 'image', 'allowlist', '204'].includes(entry)) continue;
        const link = /^\[(\w+Schema)\]\((\.\.\/\.\.\/src\/shared\/schemas\/\w+\.ts)\)$/u.exec(entry);
        if (!link) throw new Error('Missing schema link for ' + operation + ' ' + entry);
        expect(source(link[2])).toContain('export const ' + link[1]);
      }
    }
  });

  it('keeps the published application-log retention aligned with the scheduler policy', () => {
    for (const file of ['contracts.md', 'maintenance.md', '../api.md', '../operations.md']) {
      const policy = readFileSync(new URL(file, root), 'utf8');
      expect(policy, file).toMatch(new RegExp(String(APP_LOG_RETENTION_DAYS) + '( days|-day)', 'u'));
      expect(policy, file).not.toMatch(/(?:logs?|worker errors?|history).{0,190}\b30[ -]days?\b/iu);
    }
  });
});
