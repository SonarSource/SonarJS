/*
 * SonarQube JavaScript Plugin
 * Copyright (C) SonarSource Sàrl
 * mailto:info AT sonarsource DOT com
 *
 * You can redistribute and/or modify this program under the terms of
 * the Sonar Source-Available License Version 1, as published by SonarSource Sàrl.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the Sonar Source-Available License for more details.
 *
 * You should have received a copy of the Sonar Source-Available License
 * along with this program; if not, see https://sonarsource.com/license/ssal/
 */
import { rule } from './rule.js';
import { NoTypeCheckingRuleTester } from '../../../../tests/jsts/tools/testers/rule-tester.js';
import { describe, it } from 'node:test';
import { join } from 'node:path';

describe('S8780', () => {
  it('recognizes unhandled async assertions on the AVA context', () => {
    const filename = join(
      import.meta.dirname,
      '../../../../tests/jsts/tools/testers/fixtures/ava/test.spec.ts',
    );
    new NoTypeCheckingRuleTester().run('AVA async assertions', rule, {
      valid: [
        { code: "import test from 'ava'; test('no dependency', t => { t.throwsAsync(job()); });" },
        ...[
          "check('awaits', async ctx => { await ctx.throwsAsync(job()); });",
          "check('returns', ctx => { return ctx.notThrowsAsync(job()); });",
          "check('implicit return', ctx => ctx.notThrowsAsync(job()));",
          "check('other object', ctx => { other.throwsAsync(job()); });",
          "check('shadowed context', ctx => { { const ctx = other; ctx.throwsAsync(job()); } });",
          "check.skip('skipped', ctx => { ctx.throwsAsync(job()); });",
          "check('skipped assertion', ctx => { ctx.throwsAsync.skip(job()); });",
        ].map(code => ({ filename, code: "import check from 'ava'; " + code })),
      ],
      invalid: [
        "check.serial('unhandled throw', ctx => { ctx.throwsAsync(job()); });",
        "check('unhandled no-throw', async ctx => { ctx.notThrowsAsync(job()); });",
        "check('alias', ctx => { const checks = ctx; checks.throwsAsync(job()); });",
        "check('destructuring', ({ throwsAsync: rejects }) => { rejects(job()); });",
        "check('cast', ctx => { (ctx.notThrowsAsync as typeof ctx.notThrowsAsync)(job()); });",
        "const verify = ctx => { ctx.notThrowsAsync(job()); }; check('first', verify); check('second', verify);",
      ].map(code => ({
        filename,
        code: "import check from 'ava'; " + code,
        errors: [{ messageId: 'awaitOrReturn' }],
      })),
    });
  });

  it('S8780', () => {
    const ruleTester = new NoTypeCheckingRuleTester();
    ruleTester.run('Async test assertions should be awaited or returned', rule, {
      valid: [
        {
          code: `
            import { test, expect } from 'bun:test';

            test('awaits Bun assertions', async () => {
              await expect(fetchUser()).resolves.toBeDefined();
              await expect(failingJob()).rejects.toThrow();
            });

            test('keeps Bun done callbacks out of scope', done => {
              expect(fetchUser()).resolves.toBeDefined();
              done();
            });
          `,
        },
        {
          code: `
            import test from 'node:test';
            import assert from 'node:assert/strict';

            test('awaits Node assertions', async () => {
              await assert.rejects(failingJob());
              return assert.doesNotReject(fetchUser());
            });
          `,
        },
        {
          code: `
            import test from 'node:test';
            import assert from 'node:assert/strict';

            test('uses an explicit done callback alongside TestContext', (t, done) => {
              assert.rejects(failingJob());
              done();
            });
          `,
        },
        {
          code: `
            import { expect, it } from '@jest/globals';

            async function fetchUser(id) {
              return { id, name: 'Ada Lovelace' };
            }

            it('fetches user successfully', () => {
              return expect(fetchUser(1)).resolves.toHaveProperty('name');
            });

            it('rejects on invalid ID', async () => {
              await expect(fetchUser(-1)).rejects.toThrow('Invalid ID');
            });

            it('implicitly returns the promise', () =>
              expect(fetchUser(1)).resolves.not.toEqual(null));
          `,
        },
        {
          code: `
            import { expect as vitestExpect, it as vitestIt } from 'vitest';

            async function processData() {
              return [1, 2, 3];
            }

            vitestIt('processes data', () => {
              return vitestExpect(processData()).resolves.toEqual([1, 2, 3]);
            });

            vitestIt('handles errors', async () => {
              await vitestExpect(processData()).rejects.not.toThrow('Invalid ID');
            });
          `,
        },
        {
          code: `
            import { expectAsync } from 'jasmine';

            it('loads configuration', () => {
              return expectAsync(loadConfig()).toBeResolvedTo({ port: 3000 });
            });
          `,
        },
        {
          code: `
            import { test, expect as playwrightExpect } from '@playwright/test';

            test('displays welcome message', async ({ page }) => {
              await page.setContent('<h1>Welcome</h1>');
              await playwrightExpect(page.getByRole('heading')).toHaveText('Welcome');
            });
          `,
        },
        {
          code: `
            import { test, expect } from '@playwright/test';

            test('checks a value', async () => {
              expect(1).toBe(1);
              expect.soft(1).toBe(1);
              expect.poll(() => 1).toBe(1);
            });
          `,
        },
        {
          code: `
            import { expect, it } from '@jest/globals';

            it('keeps unsupported promise plumbing out of scope', () => {
              const assertion = expect(fetchUser(1)).resolves.toHaveProperty('name');
              Promise.all([expect(fetchUser(2)).resolves.toHaveProperty('id')]);
              return assertion;
            });
          `,
        },
        {
          code: `
            import { expect, it } from '@jest/globals';

            it('ignores nested callbacks and functions', () => {
              function assertLater() {
                expect(fetchUser(1)).resolves.toHaveProperty('name');
              }
              setTimeout(() => {
                expect(fetchUser(2)).resolves.toHaveProperty('id');
              });
              assertLater();
            });
          `,
        },
        {
          code: `
            import { expect, it } from '@jest/globals';

            it('does not flag synchronous assertions', () => {
              expect(user.name).toBe('Ada Lovelace');
            });
          `,
        },
        {
          code: `
            import { expect, test } from '@jest/globals';

            test('should log errors and mark job as failed', (done) => {
              failingJob.once('error', () => {
                expect(failingJob.status).toBe('FAILED');
                done();
              });
              expect(failingJob.run()).rejects.toThrow('Processor error');
            });
          `,
        },
        {
          code: `
            import { expect, it } from 'vitest';

            it('ignores done-style callbacks', function (done) {
              expect(fetchUser(1)).resolves.toHaveProperty('name');
              done();
            });
          `,
        },
      ],
      invalid: [
        {
          code: `
            import test from 'node:test';
            import assert from 'node:assert/strict';

            test('does not confuse TestContext with done', t => {
              assert.rejects(failingJob());
            });
          `,
          errors: 1,
        },
        {
          code: `
            import { test as bunTest, expect } from 'bun:test';

            bunTest('forgets to await an aliased Bun assertion', () => {
              expect(fetchUser()).resolves.toBeDefined();
            });
          `,
          errors: 1,
        },
        {
          code: `
            import { test as nodeTest } from 'node:test';
            import assert from 'node:assert/strict';

            nodeTest('forgets to await an aliased Node assertion', () => {
              assert.rejects(failingJob());
            });
          `,
          errors: 1,
        },
        {
          code: `
            import { it as bunIt, expect } from 'bun:test';

            bunIt('forgets to await an aliased Bun assertion', () => {
              expect(fetchUser()).resolves.toBeDefined();
            });
          `,
          errors: 1,
        },
        {
          code: `
            import { it as nodeIt } from 'node:test';
            import assert from 'node:assert/strict';

            nodeIt('does not confuse TestContext with done', t => {
              assert.rejects(failingJob());
            });
          `,
          errors: 1,
        },
        {
          code: `
            import { test, expect } from 'bun:test';

            test('forgets to await Bun assertions', () => {
              expect(fetchUser()).resolves.toBeDefined();
              expect(failingJob()).rejects.toThrow();
            });
          `,
          errors: 2,
        },
        {
          code: `
            import test from 'node:test';
            import assert from 'node:assert/strict';

            test('forgets to await Node assertions', () => {
              assert.rejects(failingJob());
              assert.doesNotReject(fetchUser());
            });
          `,
          errors: 2,
        },
        {
          code: `
            import { expect, it } from '@jest/globals';

            it('fetches user successfully', () => {
              expect(fetchUser(1)).resolves.toHaveProperty('name');
            });
          `,
          errors: [{ message: 'Await or return this async assertion.' }],
        },
        {
          code: `
            import { expect, it } from '@jest/globals';

            it('rejects on invalid ID', () => {
              expect(fetchUser(-1)).rejects.toThrow('Invalid ID');
            });
          `,
          errors: 1,
        },
        {
          code: `
            import { expect, test } from 'vitest';

            test('processes data', () => {
              expect(processData()).resolves.toEqual([1, 2, 3]);
            });
          `,
          errors: 1,
        },
        {
          code: `
            import { expect, it } from 'vitest';

            it('waits for an async value', () => {
              expect(getValue())
                .resolves
                .toBe(1);
            });
          `,
          errors: 1,
        },
        {
          code: `
            import { expect as vitestExpect, it as vitestIt } from 'vitest';

            vitestIt('exports an invoice', () => {
              vitestExpect(exportInvoice('INV-2026-001')).resolves.toBeInstanceOf(Buffer);
            });
          `,
          errors: 1,
        },
        {
          code: `
            import * as vitest from 'vitest';

            vitest.test('waits for a namespaced expect call', () => {
              vitest.expect(fetchUser(1)).resolves.toHaveProperty('name');
            });
          `,
          errors: 1,
        },
        {
          code: `
            import { expect, it } from '@jest/globals';

            it('supports not around async modifiers', () => {
              expect(fetchUser(1)).not.resolves.not.toEqual(null);
              expect(fetchUser(2)).rejects.not.toThrow('Invalid ID');
            });
          `,
          errors: 2,
        },
        {
          code: `
            import { expectAsync } from 'jasmine';

            it('loads configuration', () => {
              expectAsync(loadConfig()).toBeResolvedTo({ port: 3000 });
            });
          `,
          errors: 1,
        },
        {
          code: `
            import * as jasmine from 'jasmine';

            it('loads configuration', () => {
              jasmine.expectAsync(loadConfig()).toBeResolvedTo({ port: 3000 });
            });
          `,
          errors: 1,
        },
        {
          code: `
            import { test, expect } from '@playwright/test';

            test('displays welcome message', async ({ page }) => {
              await page.setContent('<h1>Welcome</h1>');
              expect(page.getByRole('heading')).toHaveText('Welcome');
            });
          `,
          errors: [{ message: 'Await or return this async assertion.' }],
        },
        {
          code: `
            import { test as pwTest, expect as playwrightExpect } from '@playwright/test';

            pwTest('shows the account menu after login', async ({ page }) => {
              playwrightExpect(page.getByRole('button', { name: 'Account' })).toBeVisible();
            });
          `,
          errors: 1,
        },
        {
          code: `
            import * as playwright from '@playwright/test';

            playwright.test('shows the account menu after login', async ({ page }) => {
              playwright.expect(page.getByRole('button', { name: 'Account' })).toBeVisible();
            });
          `,
          errors: 1,
        },
        {
          code: `
            import { test, expect } from '@playwright/test';

            test('shows the account menu after login accessed with computed member syntax', async ({ page }) => {
              expect(page.getByRole('button', { name: 'Account' }))['not'].toBeVisible();
            });
          `,
          errors: 1,
        },
        {
          code: `
            import { expect, it } from '@jest/globals';

            it('waits for an async value accessed with computed member syntax', () => {
              expect(fetchUser(1))['not'].resolves.toHaveProperty('name');
            });
          `,
          errors: 1,
        },
        {
          code: `
            import { test, expect } from '@playwright/test';

            test('checks accessibility assertions', async ({ page }) => {
              expect(page.getByRole('button')).toHaveRole('button');
              expect(page.getByRole('button')).toContainClass('primary');
              expect(page.getByRole('button')).toHaveAccessibleDescription('Submits the form');
              expect(page.getByRole('button')).toHaveAccessibleName('Submit');
              expect(page.getByRole('main')).toMatchAriaSnapshot();
            });
          `,
          errors: 5,
        },
        {
          code: `
            import { expect, it } from '@jest/globals';

            it('reports nested async assertions', () => {
              if (Math.random() > 0.5) {
                expect(fetchUser(1)).resolves.toHaveProperty('name');
              } else {
                for (const id of [1, 2, 3]) {
                  expect(fetchUser(id)).resolves.toHaveProperty('name');
                }
              }
              try {
                expect(fetchUser(2)).resolves.toHaveProperty('name');
              } finally {
                expect(fetchUser(3)).resolves.toHaveProperty('name');
              }
              switch (Math.random()) {
                case 0:
                  expect(fetchUser(4)).resolves.toHaveProperty('name');
                  break;
              }
            });
          `,
          errors: 5,
        },
      ],
    });
  });
});
