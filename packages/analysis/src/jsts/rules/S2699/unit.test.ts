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
import {
  DefaultParserRuleTester,
  NoTypeCheckingRuleTester,
  RuleTester,
} from '../../../../tests/jsts/tools/testers/rule-tester.js';
import { rule } from './rule.js';
import { describe, it } from 'node:test';
import { join } from 'node:path';

// The file itself never has to exist: the path only anchors the nearest-`package.json`
// lookup to a manifest with no dependencies, so uvu is detected from imports alone.
const uvuOnlyFixture = join(import.meta.dirname, 'fixtures', 'uvu-only', 'test.js');

function supertestFactoryTestCase(factory: string, body: string): string {
  return `
import { it } from 'node:test';
import request from 'supertest';
${factory}
it('checks the response', async () => {
  ${body}
});
`;
}

describe('S2699', () => {
  it('checks assertions in AVA tests', () => {
    const projectDir = join(
      import.meta.dirname,
      '../../../../tests/jsts/tools/testers/fixtures/ava',
    );
    const filename = join(projectDir, 'test.spec.ts');
    const valid = [
      "import test from 'ava'; test('adds', t => { t.is(1 + 1, 2); });",
      "import check from 'ava'; check.serial.only('adds', ctx => ctx.deepEqual([1], [1]));",
      "const check = require('ava'); check.failing('known failure', ctx => ctx.fail());",
      "import test from 'ava'; test('checks in a helper', t => assertResult(t));",
      "import test from 'ava'; test('context alias', t => { const checks = t; checks.is(2, 2); });",
      "import test from 'ava'; test('destructured parameter', ({ is }) => { is(2, 2); });",
      "import test from 'ava'; test('renamed assertion', ({ is: equal }) => { equal(2, 2); });",
      "import test from 'ava'; test('local destructuring', t => { const { is: equal } = t; equal(2, 2); });",
      "import test from 'ava'; test('extracted assertion', t => { const equal = t.is; equal(2, 2); });",
      "import test from 'ava'; test('template key', t => { t[`is`](2, 2); });",
      "import test from 'ava'; test('uses a plan', t => t.plan(0));",
      "import test from 'ava'; test('skips an assertion', t => t.is.skip(1, 2));",
      "import test from 'ava'; import assert from 'node:assert/strict'; test('uses another assertion library', () => assert.equal(1, 1));",
      "import test from 'ava'; function it() {} it('unrelated', () => {});",
      "import test from 'ava'; test.skip('skips', () => {}); test.serial.todo('later');",
      "import test from 'ava'; function check(t) { t.is(1 + 1, 2); } test('adds', check);",
    ];
    const invalid = [
      "import test from 'ava'; test('missing', () => {});",
      "import test from 'ava'; const title = 'adds'; test(title, () => {});",
      "import test from 'ava'; test('adds ' + 1, t => t.log('no assertion'));",
      "import check from 'ava'; check.serial.only('missing', t => t.log('no assertion'));",
      "import test from 'ava'; test('wrong receiver', t => { const other = { is() {} }; other.is(1, 2); });",
      "import test from 'ava'; test('shadowed context', t => [1].forEach(t => t.is(1, 2)));",
      "import test from 'ava'; test('reassigned alias', t => { let checks = t; checks = other; checks.is(1, 2); });",
      "import test from 'ava'; test('shadowed destructured assertion', ({ is }) => { { const is = other; is(1, 2); } });",
      "import test from 'ava'; test('reads without calling', t => { const equal = t.is; });",
      "import test from 'ava'; test('context is not a Mocha done callback', t => t(new Error()));",
      "import test from 'ava'; const check = t => t.log('no assertion'); test('missing', check);",
    ];
    new DefaultParserRuleTester().run('AVA execution context', rule, {
      valid: valid.map(code => ({ code, filename })),
      invalid: invalid.map(code => ({ code, filename, errors: 1 })),
    });

    const typedBindings = [
      "import anyTest, { type TestFn } from 'ava'; const test = anyTest as TestFn<{ value: number }>;",
      "const test = require('ava') as import('ava').TestFn<{ value: number }>;",
      "const anyTest = require('ava'); const test = anyTest as import('ava').TestFn<{ value: number }>;",
    ];
    const typedAssertions = [
      "import test from 'ava'; test('cast context', t => { (t as typeof t).is(2, 2); });",
      "import test from 'ava'; test('cast assertion', t => { (t.is as typeof t.is)(2, 2); });",
      "import test from 'ava'; test('non-null context', t => { t!.is(2, 2); });",
    ];
    for (const Tester of [NoTypeCheckingRuleTester, RuleTester]) {
      new Tester({
        parserOptions: {
          project: Tester === RuleTester ? join(projectDir, 'tsconfig.json') : undefined,
        },
      }).run('AVA execution context (' + Tester.name + ')', rule, {
        valid: [
          ...valid,
          ...typedAssertions,
          ...typedBindings.map(setup => setup + "test.serial('adds', ctx => ctx.is(1 + 1, 2));"),
        ].map(code => ({ code, filename })),
        invalid: [
          ...invalid,
          ...typedBindings.map(setup => setup + "test.serial('missing', () => {});"),
        ].map(code => ({
          code,
          filename,
          errors: 1,
        })),
      });
    }

    new DefaultParserRuleTester().run(
      'AVA detection requires a declared dependency and an import',
      rule,
      {
        valid: [
          { code: "import check from 'ava'; check.serial('no dependency', () => {});" },
          { code: "check.serial('no import', () => {});", filename },
        ],
        invalid: [],
      },
    );

    const withJest = join(import.meta.dirname, 'jest', 'fixtures', 'ava', 'test.spec.js');
    new DefaultParserRuleTester().run('AVA tests in a project with Jest', rule, {
      valid: [{ code: valid[0], filename: withJest }],
      invalid: [
        {
          code: valid[0] + "it('missing a Jest assertion', () => {});",
          filename: withJest,
          errors: 1,
        },
      ],
    });
  });

  it('S2699', () => {
    const ruleTester = new DefaultParserRuleTester();
    ruleTester.run(`Test cases must have assertions`, rule, {
      valid: [
        {
          code: `
import test from 'node:test';
import { Template } from 'aws-cdk-lib/assertions';

test('recognizes AWS CDK template assertions', () => {
  const template = Template.fromStack({});
  template.hasResourceProperties('AWS::S3::Bucket', {});
  template.resourceCountIs('AWS::S3::Bucket', 1);
});
`,
        },
        {
          code: `
import test from 'node:test';
import { Annotations, Tags, Template } from 'aws-cdk-lib/assertions';

test('recognizes documented AWS CDK assertion APIs', () => {
  Template.fromStack({}).resourcePropertiesCountIs('AWS::S3::Bucket', {}, 1);
  Template.fromJSON({}).hasResource('AWS::S3::Bucket', {});
  Template.fromJSON({}).allResources('AWS::S3::Bucket', {});
  Template.fromJSON({}).allResourcesProperties('AWS::S3::Bucket', {});
  Template.fromJSON({}).hasParameter('parameter', {});
  Template.fromJSON({}).hasOutput('output', {});
  Template.fromJSON({}).hasMapping('mapping', {});
  Template.fromJSON({}).hasCondition('condition', {});
  Template.fromString('{}').templateMatches({});
  Annotations.fromStack({}).hasError('*', 'error');
  Annotations.fromStack({}).hasNoError('*', 'error');
  Annotations.fromStack({}).hasWarning('*', 'warning');
  Annotations.fromStack({}).hasNoWarning('*', 'warning');
  Annotations.fromStack({}).hasInfo('*', 'info');
  Annotations.fromStack({}).hasNoInfo('*', 'info');
  Tags.fromStack({}).hasValues({});
  Tags.fromStack({}).hasNone();
});
`,
        },
        {
          code: `
import { test, expect } from 'bun:test';

test('includes a Bun expectation', () => {
  expect(1).toBe(1);
});
          `,
        },
        {
          code: `
const chai = require('chai');
const { expect } = chai;
describe('chai test cases', () => {
  it('expect', () => {
    expect(1).to.equal(2);
  });
  it('should go into function', () => {
    funcWithExpect();
  });
  it('repeated function calls should work', () => {
    funcWithExpect();
  });
});

function funcWithExpect() {
  expect(1).to.equal(2);
}
          `,
        },
        {
          code: `
const chai = require('chai');
describe('global expect', () => {
  it('expect', () => {
    expect(5).toEqual(4);
  });
});
          `,
        },
        {
          code: `
const chai = require('chai');
describe('chai should chains', () => {
  it('recognizes property and lengthOf chains', () => {
    const user = { pets: ['cat', 'dog', 'bird', 'fish'] };
    user.should.have.property('pets').with.lengthOf(4);
  });
});
          `,
        },
        {
          code: `
const chai = require('chai');
describe('chai should property assertions', () => {
  it('recognizes terminal assertion properties', () => {
    const warning = { isVisible: () => true };
    warning.isVisible().should.be.true;
  });
});
          `,
        },
        {
          code: `
const chai = require('chai');
describe('chai direct terminal should properties', () => {
  it('recognizes direct terminal properties and longer non-terminal chains', () => {
    const warning = {};
    warning.should.exist;
    warning.should.exist.and.be.true;
    warning.should.exist.and.be.a('object');

    const status = true;
    status.should.to.be.be.true;
  });
});
          `,
        },
        {
          code: `
const chai = require('chai');
describe('chai direct method should properties', () => {
  it('recognizes direct method assertions', () => {
    const value = 2;
    value.should.equal(2);

    const promiseResult = 2;
    promiseResult.should.eventually.equal(2);
  });
});
          `,
        },
        {
          code: `
const chai = require('chai');
describe('sinon-chai style terminal calls', () => {
  it('recognizes calledWith on should chains', () => {
    const submitPassword = { should: { have: { been: { calledWith: () => {} } } } };
    submitPassword.should.have.been.calledWith('secret');
  });
});
          `,
        },
        {
          code: `
const chai = require('chai');
const { assert } = chai;
describe('additional chai assert methods', () => {
  it('recognizes instance and is', () => {
    function Constructor() {}
    const value = new Constructor();
    assert.instance(value, Constructor);
    assert.is(value, value);
  });
});
          `,
        },
        {
          code: `
const assert = require('uvu/assert');
const { describe, it } = require('node:test');

describe('uvu assert methods', () => {
  it('recognizes instance', () => {
    function Constructor() {}
    assert.instance(new Constructor(), Constructor);
  });
  it('recognizes is', () => {
    assert.is('ready', 'ready');
  });
  it('recognizes ok', () => {
    assert.ok('ready');
  });
  it('recognizes equal', () => {
    assert.equal({ status: 'ready' }, { status: 'ready' });
  });
  it('recognizes match', () => {
    assert.match('ready', /ready/);
  });
  it('recognizes type', () => {
    assert.type('ready', 'string');
  });
  it('recognizes snapshot', () => {
    assert.snapshot('ready', 'ready');
  });
  it('recognizes fixture', () => {
    assert.fixture('ready', 'ready');
  });
  it('recognizes throws', () => {
    assert.throws(() => { throw new Error('expected'); });
  });
  it('recognizes unreachable', () => {
    assert.unreachable('unexpected');
  });
  it('recognizes is.not', () => {
    assert.is.not('ready', 'failed');
  });
  it('recognizes bare not', () => {
    assert.not(false);
  });
  it('recognizes not.ok', () => {
    assert.not.ok(false);
  });
  it('recognizes not.equal', () => {
    assert.not.equal('ready', 'failed');
  });
  it('recognizes not.type', () => {
    assert.not.type('ready', 'number');
  });
});
          `,
        },
        {
          code: `
const { expect, expect: renamedExpect, test } = require('@playwright/test');

test('recognizes Playwright expect.poll', async () => {
  await expect.poll(() => 'ready').toBe('ready');
  await renamedExpect.poll(() => 'ready').toEqual('ready');
  await require('@playwright/test').expect.poll(() => 'ready').toBe('ready');
});
          `,
        },
        {
          code: `
describe('no import from test library', () => {
  it('should not fail', () => {
    // no-op
  });
});
`,
        },
        {
          code: `
const assert = require('assert');
describe('assert imported without a supported test framework', () => {
  it('should not activate the rule', () => {
    const x = 1 + 2;
  });
});
`,
        },
        {
          code: `
const assert = require('uvu/assert');
describe('uvu/assert imported without a supported test framework', () => {
  it('should not activate the rule', () => {
    const x = 1 + 2;
  });
});
`,
        },
        // RxJS marble testing: expectObservable/expectSubscriptions should be recognized as assertions
        {
          code: `
const chai = require('chai');
describe('RxJS marble testing', () => {
  it('should recognize expectObservable as an assertion', () => {
    const observable = { toObservable: () => 'a' };
    expectObservable(observable).toBe('(a|)');
  });
});
`,
        },
        {
          code: `
const chai = require('chai');
describe('RxJS marble testing', () => {
  it('should recognize expectSubscriptions as an assertion', () => {
    const source = hot('----a----b----c----|');
    expectSubscriptions(source.subscriptions).toBe(['^ !']);
  });
});
`,
        },
        // expectTypeOf from vitest/expect-type libraries should be recognized as an assertion
        {
          code: `
const chai = require('chai');
describe('Type testing', () => {
  it('should recognize expectTypeOf as an assertion', () => {
    expectTypeOf({ a: 1 }).toEqualTypeOf();
  });
});
`,
        },
        // Mocha done() callback patterns that ARE assertions (false positives to fix)
        // Pattern 1: done(new Error(...)) in conditional branches - direct call with argument
        {
          code: `
const chai = require('chai');
describe('Observable.using', () => {
  it('should dispose of the resource when the subscription is disposed', (done) => {
    let disposed = false;
    const subscription = { unsubscribe: () => { disposed = true; } };
    subscription.unsubscribe();
    if (disposed) {
      done();
    } else {
      done(new Error('disposed should be true but was false'));
    }
  });
});
`,
        },
        // Pattern 2: done(new Error(...)) in subscribe-like callbacks - direct call with argument
        {
          code: `
const chai = require('chai');
describe('Observable.prototype.auditTime', () => {
  it('should not emit values when source completes immediately', (done) => {
    const onValue = (x) => {
      done(new Error('should not be called'));
    };
    const onComplete = () => {
      done();
    };
    onComplete();
  });
});
`,
        },
        // Pattern 3: .catch(done) - done receives rejection error
        {
          code: `
const chai = require('chai');
describe('Promise error handling', () => {
  it('should resolve without error', (done) => {
    asyncOperation()
      .then((result) => {
        done();
      })
      .catch(done);
  });
});
`,
        },
        // Pattern 4: .then(_, done) - done as second argument receives rejection
        {
          code: `
const chai = require('chai');
describe('Promise rejection handling', () => {
  it('should resolve without rejection', (done) => {
    asyncOperation()
      .then(
        (result) => { done(); },
        done
      );
  });
});
`,
        },
        // Pattern 5: .subscribe(_, done) - done as second argument (error position in RxJS)
        {
          code: `
const chai = require('chai');
describe('Observable error handling', () => {
  it('should complete without error', (done) => {
    observable.subscribe(
      (value) => {},
      done,
      () => { done(); }
    );
  });
});
`,
        },
        // Pattern 6: .subscribe({ error: done }) - done in error property
        {
          code: `
const chai = require('chai');
describe('Observable error handling with object syntax', () => {
  it('should complete without error using object subscription', (done) => {
    observable.subscribe({
      next: (value) => {},
      error: done,
      complete: () => { done(); }
    });
  });
});
`,
        },
        {
          code: `
import { expect as playwrightExpect, test } from '@playwright/test';
test('aliased expect import', async ({ page }) => {
  await playwrightExpect(page.locator('div')).toBeVisible();
});
`,
        },
        {
          code: `
import { expect, test } from '@playwright/test';
import { expect as playwrightExpect } from '@playwright/test';

test('member-based playwright expect entrypoints', async ({ page }) => {
  await test.expect.configure({ timeout: 1000 })(page.locator('div')).toBeVisible();
  await expect.configure({ timeout: 1000 })(page.locator('div')).toBeVisible();
  await playwrightExpect.soft(page.locator('div')).toBeVisible();
  await playwrightExpect.poll(() => 1).toBe(1);
  await playwrightExpect.configure({ timeout: 1000 })(page.locator('div')).toBeVisible();
});
`,
        },
        {
          // `node:test` hands the test its own assertion API on the context parameter.
          code: `
import test from 'node:test';
import { startVitest } from 'vitest/node';

await test('importing vitest in the global setup is reported as an error', async t => {
  const vitest = await startVitest('test', [], {
    root: './fixtures/globalSetup',
    globalSetup: ['./failing.ts'],
    reporters: [{}],
  });
  const modules = vitest.state.getTestModules();
  t.assert.equal(modules.length, 1);
  t.assert.equal(modules[0].state(), 'passed');
});
`,
        },
        {
          code: `
import { it } from 'node:test';

it('recognizes the context assertion in a named entry point', ctx => {
  ctx.assert.ok(value);
});
`,
        },
        {
          code: `
import test from 'node:test';
import { startVitest } from 'vitest/node';

test.skip('recognizes a context assertion in a skipped test', t => {
  t.assert.ok(startVitest);
});
`,
        },
      ],
      invalid: [
        {
          // `assert` here is an unrelated local, not the runner-supplied test context.
          code: `
import test from 'node:test';
import assert from 'node:assert';

test('a lookalike receiver is not a test context', () => {
  const helper = { assert: { equal() {} } };
  helper.assert.equal(1, 1);
});
`,
          errors: 1,
        },
        {
          code: `
import { test } from 'bun:test';

test('has no Bun assertion', () => {});
          `,
          errors: 1,
        },
        {
          code: `
const chai = require('chai');
describe('chai test cases', () => {
  it('no assertion', () => {
    const x = 1 + 2;
  });
});`,
          errors: 1,
        },
        {
          code: `
const chai = require('chai');
describe('bare should access', () => {
  it('should raise when should is not completed', () => {
    const user = {};
    user.should;
  });
});`,
          errors: 1,
        },
        {
          code: `
const chai = require('chai');
describe('incomplete should chains', () => {
  it('should raise when should only has language chains', () => {
    const value = true;
    value.should.to.be;
  });
});`,
          errors: 1,
        },
        {
          code: `
const chai = require('chai');
describe('unknown should chains', () => {
  it('should raise when should ends with an unknown property', () => {
    const helper = {};
    helper.should.eventually;
  });
});`,
          errors: 1,
        },
        {
          code: `
const chai = require('chai');
describe('terminal should chains with extra properties', () => {
  it('should raise when a terminal property is extended', () => {
    const helper = {};
    helper.should.exist.and;
  });
});`,
          errors: 1,
        },
        {
          code: `
const chai = require('chai');
describe('unrelated method names', () => {
  it('should raise when methods only look like assertions', () => {
    const helper = {
      property() {},
      lengthOf() {},
      calledWith() {},
    };
    helper.property('pets');
    helper.lengthOf(4);
    helper.calledWith('secret');
  });
});`,
          errors: 1,
        },
        {
          code: `
const chai = require('chai');
describe('shadowed assert helper', () => {
  it('should raise for local assert objects', () => {
    const assert = {
      instance() {},
      is() {},
      ok() {},
    };
    assert.instance({}, Object);
    assert.is(1, 1);
  });
});`,
          errors: 1,
        },
        {
          code: `
const assert = require('uvu/assert');
const { describe, it } = require('node:test');

describe('unknown uvu assert methods', () => {
  it('raises when the method is outside the whitelist', () => {
    assert.custom('ready');
  });
});`,
          errors: 1,
        },
        {
          code: `
const assert = require('uvu/assert');
const { describe, it } = require('node:test');

describe('chained unknown uvu assert methods', () => {
  it('raises when a whitelisted method has an unknown chained member', () => {
    assert.equal.custom('ready');
  });
});`,
          errors: 1,
        },
        {
          code: `
const assert = require('uvu/assert');
const { describe, it } = require('node:test');

describe('unsupported uvu negated assert forms', () => {
  it('raises when the negated method is outside the documented API', () => {
    assert.not.is('actual', 'expected');
  });
});`,
          errors: 1,
        },
        {
          code: `
const assert = require('uvu/assert');
const { describe, it } = require('node:test');

describe('unsupported uvu negated assert forms', () => {
  it('raises when the negated method is outside the documented API', () => {
    assert.not.unreachable('unexpected');
  });
});`,
          errors: 1,
        },
        {
          filename: uvuOnlyFixture,
          code: `
import { test } from 'uvu';
import assert from 'uvu/assert';

test('native uvu tests without assertions are reported', () => {
  const value = 1 + 2;
});
`,
          errors: 1,
        },
        {
          code: `
const { expect, test } = require('@playwright/test');

test('bare expect.poll does not assert', async () => {
  await expect.poll(() => 'ready');
});`,
          errors: 1,
        },
        // expectX function without chained assertion method should still raise
        {
          code: `
const chai = require('chai');
describe('expectX without assertion', () => {
  it('should raise when expectSomething has no chained method', () => {
    expectSomething(value);
  });
});`,
          errors: 1,
        },
        // Tests using done() callback without assertions should still raise
        {
          code: `
const chai = require('chai');
const mocha = require('mocha');
describe('async tests', () => {
  it('should raise when only using done callback without assertions', (done) => {
    setTimeout(() => {
      done();
    }, 100);
  });
});`,
          errors: 1,
        },
        // done() in .finally() should still raise - finalize only signals completion, not assertion
        {
          code: `
const chai = require('chai');
const mocha = require('mocha');
describe('async tests with finally', () => {
  it('should raise when done is only in finally', (done) => {
    asyncOperation().finally(done);
  });
});`,
          errors: 1,
        },
        // done() as first argument to .then() should still raise - success position only
        {
          code: `
const chai = require('chai');
const mocha = require('mocha');
describe('async tests with then', () => {
  it('should raise when done is only first arg of then', (done) => {
    asyncOperation().then(done);
  });
});`,
          errors: 1,
        },
        // done() as first argument to .subscribe() should still raise - next position only
        {
          code: `
const chai = require('chai');
const mocha = require('mocha');
describe('async tests with subscribe', () => {
  it('should raise when done is only first arg of subscribe', (done) => {
    observable.subscribe(done);
  });
});`,
          errors: 1,
        },
        // done() as third argument to .subscribe() should still raise - complete position
        {
          code: `
const chai = require('chai');
const mocha = require('mocha');
describe('async tests with subscribe complete', () => {
  it('should raise when done is third arg of subscribe', (done) => {
    observable.subscribe(() => {}, () => {}, done);
  });
});`,
          errors: 1,
        },
        // RxJS finalize(done) should still raise - finalize calls callback without arguments
        {
          code: `
const chai = require('chai');
const mocha = require('mocha');
describe('async tests with RxJS finalize', () => {
  it('should raise when done is in finalize', (done) => {
    observable.pipe(finalize(done)).subscribe();
  });
});`,
          errors: 1,
        },
      ],
    });
    const typedRuleTester = new RuleTester();
    typedRuleTester.run('Test cases must have assertions', rule, {
      valid: [
        {
          code: `
import test from 'node:test';
import { HttpTestingController } from '@angular/common/http/testing';

declare const httpMock: HttpTestingController;

test('recognizes HttpTestingController assertions', () => {
  httpMock.expectOne();
  httpMock.expectNone();
  httpMock.verify();
});
`,
        },
        {
          code: `
import test from 'node:test';
import { Template } from 'aws-cdk-lib/assertions';

test('recognizes typed AWS CDK template assertions', () => {
  const template = Template.fromStack({});
  template.hasResourceProperties('AWS::S3::Bucket', {});
  template.resourceCountIs('AWS::S3::Bucket', 1);
});
`,
        },
        {
          code: `
import test from 'node:test';
import { startVitest } from 'vitest/node';

test.only('recognizes a typed context assertion in a focused test', t => {
  t.assert.ok(startVitest);
});
`,
        },
        {
          code: `
import test, { beforeEach } from 'node:test';
import { Template } from 'aws-cdk-lib/assertions';

let template: Template;
beforeEach(() => {
  template = Template.fromStack({});
});

test('recognizes setup-initialized AWS CDK assertions', () => {
  template.hasResourceProperties('AWS::S3::Bucket', {});
});
`,
        },
        {
          code: `
import test from 'node:test';
import { Annotations, Tags, Template } from 'aws-cdk-lib/assertions';

test('recognizes typed AWS CDK assertion APIs', () => {
  Template.fromStack({}).resourcePropertiesCountIs('AWS::S3::Bucket', {}, 1);
  Template.fromJSON({}).hasResource('AWS::S3::Bucket', {});
  Template.fromJSON({}).allResources('AWS::S3::Bucket', {});
  Template.fromJSON({}).allResourcesProperties('AWS::S3::Bucket', {});
  Template.fromJSON({}).hasParameter('parameter', {});
  Template.fromJSON({}).hasOutput('output', {});
  Template.fromJSON({}).hasMapping('mapping', {});
  Template.fromJSON({}).hasCondition('condition', {});
  Template.fromString('{}').templateMatches({});
  Annotations.fromStack({}).hasError('*', 'error');
  Annotations.fromStack({}).hasNoError('*', 'error');
  Annotations.fromStack({}).hasWarning('*', 'warning');
  Annotations.fromStack({}).hasNoWarning('*', 'warning');
  Annotations.fromStack({}).hasInfo('*', 'info');
  Annotations.fromStack({}).hasNoInfo('*', 'info');
  Tags.fromStack({}).hasValues({});
  Tags.fromStack({}).hasNone();
});
`,
        },
        {
          code: `import { Mock } from "vitest";
          const input = Math.sqrt(4)
describe('no import from test library', () => {
  it('should not fail', () => {
      expect(input).to.equal(2) // chai API
  });
});`,
        },
        // RxJS marble testing in TypeScript: expectObservable/expectSubscriptions
        {
          code: `
import { expect } from 'chai';

declare global {
  interface Object {
    should: any;
  }
}

describe('typed chai should chains', () => {
  it('should recognize property and lengthOf chains', () => {
    const user = { pets: ['cat', 'dog', 'bird', 'fish'] };
    user.should.have.property('pets').with.lengthOf(4);
  });

  it('should recognize terminal property assertions', () => {
    const warning = { isVisible: () => true };
    warning.isVisible().should.be.true;
  });

  it('should recognize property terminals beyond the common ones', () => {
    const list = [];
    list.should.be.empty;
  });

  it('should recognize direct terminal properties and longer non-terminal chains', () => {
    const payload = {};
    payload.should.exist;
    payload.should.exist.and.be.true;
    payload.should.exist.and.be.a('object');

    const status = true;
    status.should.to.be.be.true;

    const promiseResult = 2;
    promiseResult.should.eventually.equal(2);
  });

  it('should recognize call terminals on locals that do not resolve', () => {
    const value = 2;
    value.should.equal(2);
  });
});
`,
        },
        {
          code: `
import { assert, expect } from 'chai';

describe('typed chai assert additions', () => {
  it('should recognize instance and is', () => {
    class Constructor {}
    const value = new Constructor();
    assert.instance(value, Constructor);
    assert.is(value, value);
  });
});
`,
        },
        {
          code: `
const chai = require('chai');

declare global {
  interface Object {
    should: any;
  }
}

describe('typed commonjs chai should chains', () => {
  it('should recognize terminal property assertions', () => {
    const value = true;
    value.should.be.true;
  });
});
`,
        },
        {
          code: `
import { expect } from 'chai';

declare function expectObservable(observable: any): { toBe: (expected: string) => void };
declare function expectSubscriptions(subscriptions: any): { toBe: (expected: string[]) => void };

describe('RxJS marble testing with types', () => {
  it('should recognize expectObservable as an assertion', () => {
    const observable = {};
    expectObservable(observable).toBe('(a|)');
  });

  it('should recognize expectSubscriptions as an assertion', () => {
    const subscriptions: any[] = [];
    expectSubscriptions(subscriptions).toBe(['^ !']);
  });
});
`,
        },
        {
          code: `
import { expect } from 'chai';

declare function expectAsync<T>(promise: Promise<T>): {
  toBeResolved: () => Promise<void>;
  not: { toBeResolved: () => Promise<void> };
};

describe('Jasmine async matchers', () => {
  it('should recognize expectAsync as an assertion', async () => {
    await expectAsync(Promise.resolve(1)).toBeResolved();
  });

  it('should recognize chained not.toBeResolved', async () => {
    await expectAsync(Promise.reject(1)).not.toBeResolved();
  });
});
`,
        },
        // expectTypeOf in TypeScript
        {
          code: `
import { expect } from 'chai';

declare function expectTypeOf<T>(value: T): { toEqualTypeOf: <U>() => void; toBe: () => void };

describe('Type testing with expectTypeOf', () => {
  it('should recognize expectTypeOf as an assertion', () => {
    expectTypeOf({ a: 1 }).toEqualTypeOf<{ a: number }>();
  });
});
`,
        },
        {
          code: `
import test from 'node:test';
import assert from 'node:assert/strict';

declare const actual: string;
declare const expected: string;
declare const items: unknown[];
declare const message: string;

test('has assertions', () => {
  assert.equal(actual, expected);
  assert.deepEqual(items, []);
  assert.match(message, /ok/);
});
`,
        },
        {
          code: `
import test from 'node:test';
import * as assert from 'node:assert/strict';

declare const value: unknown;
declare const actual: string;
declare const unexpected: string;
declare const message: string;

test('has assertions', () => {
  assert.ok(value);
  assert.notEqual(actual, unexpected);
  assert.doesNotMatch(message, /error/);
});
`,
        },
        {
          code: `
import test from 'node:test';
import { equal, deepEqual, strictEqual, throws } from 'node:assert/strict';

declare const actual: string;
declare const expected: string;
declare const items: unknown[];
declare function run(): void;

test('has assertions', () => {
  equal(actual, expected);
  deepEqual(items, []);
  strictEqual(actual, expected);
  throws(() => run());
});
`,
        },
        {
          code: `
import test from 'node:test';
const assert = require('node:assert/strict');

declare const actual: string;
declare const expected: string;
declare function run(): void;

test('has assertions', () => {
  assert.equal(actual, expected);
  assert.doesNotThrow(() => run());
});
`,
        },
        {
          code: `
import { describe, it } from 'node:test';
import assert from 'uvu/assert';

describe('typed uvu assert methods', () => {
  it('recognizes instance', () => {
    class Constructor {}
    assert.instance(new Constructor(), Constructor);
  });
  it('recognizes is', () => {
    assert.is('ready', 'ready');
  });
  it('recognizes ok', () => {
    assert.ok('ready');
  });
  it('recognizes equal', () => {
    assert.equal({ status: 'ready' }, { status: 'ready' });
  });
  it('recognizes match', () => {
    assert.match('ready', /ready/);
  });
  it('recognizes type', () => {
    assert.type('ready', 'string');
  });
  it('recognizes snapshot', () => {
    assert.snapshot('ready', 'ready');
  });
  it('recognizes fixture', () => {
    assert.fixture('ready', 'ready');
  });
  it('recognizes throws', () => {
    assert.throws(() => { throw new Error('expected'); });
  });
  it('recognizes unreachable', () => {
    assert.unreachable('unexpected');
  });
  it('recognizes is.not', () => {
    assert.is.not('ready', 'failed');
  });
  it('recognizes bare not', () => {
    assert.not(false);
  });
  it('recognizes not.ok', () => {
    assert.not.ok(false);
  });
  it('recognizes not.equal', () => {
    assert.not.equal('ready', 'failed');
  });
  it('recognizes not.type', () => {
    assert.not.type('ready', 'number');
  });
});
`,
        },
        {
          code: `
import { expect, expect as renamedExpect, test } from '@playwright/test';

test('recognizes typed Playwright expect.poll', async () => {
  await expect.poll(() => 'ready').toBe('ready');
  await renamedExpect.poll(() => 'ready').toEqual('ready');
});
`,
        },
        {
          code: `
import request from 'supertest';

describe('typed Supertest assertions', () => {
  it('recognizes a direct assertion', async () => {
    await request(app).get('/foo').expect(200);
  });

  it('recognizes an assertion after sending a body', async () => {
    await request(app).post('/foo').send({ a: 1 }).expect(201);
  });

  it('recognizes an assertion after setting a header', async () => {
    await request(app).get('/foo').set('Authorization', 'token').expect(200);
  });

  it('recognizes an assertion after setting a header and sending a body', async () => {
    await request(app).post('/foo').set('Authorization', 'token').send({ a: 1 }).expect(201);
  });
});
`,
        },
        {
          code: `
import test from 'node:test';
import assert from 'node:assert/strict';

type AssertionHelper = (actual: unknown, expected: unknown) => void;

declare const actual: unknown;
declare const expected: unknown;

const check: AssertionHelper = (actual, expected) =>
  assert.deepEqual(actual, expected);

test('has helper assertion', () => {
  check(actual, expected);
});
`,
        },
        {
          code: `
import test from 'node:test';
import assert from 'node:assert/strict';

type AssertionHelper = (actual: unknown, expected: unknown) => void;

declare const actual: unknown;
declare const expected: unknown;

const helpers: { check: AssertionHelper } = {
  check: (actual, expected) => assert.deepEqual(actual, expected),
};

test('has helper assertion', () => {
  helpers.check(actual, expected);
});
`,
        },
        {
          code: `
import test from 'node:test';
import assert from 'node:assert/strict';

type Assert = {
  equal(actual: unknown, expected: unknown): void;
};

declare const actual: unknown;
declare const expected: unknown;

const checkers: Assert = {
  equal(actual, expected) {
    assert.deepEqual(actual, expected);
  },
};

test('has helper assertion', () => {
  checkers.equal(actual, expected);
});
`,
        },
        // Chained property access: expectObservable(...).not.toBe(...)
        {
          code: `
import { expect } from 'chai';

declare function expectObservable(observable: any): { not: { toBe: (expected: string) => void }; toBe: (expected: string) => void };

describe('RxJS marble testing with chained access', () => {
  it('should recognize expectObservable with chained not.toBe', () => {
    const observable = {};
    expectObservable(observable).not.toBe('(a|)');
  });
});
`,
        },
        // TypeScript: done(new Error(...)) in conditional branches - direct call with argument
        {
          code: `
import { expect } from 'chai';

describe('Observable.using', () => {
  it('should dispose of the resource when the subscription is disposed', (done: (err?: Error) => void) => {
    let disposed = false;
    const subscription = { unsubscribe: () => { disposed = true; } };
    subscription.unsubscribe();
    if (disposed) {
      done();
    } else {
      done(new Error('disposed should be true but was false'));
    }
  });
});
`,
        },
        // TypeScript: .catch(done) - done receives rejection error
        {
          code: `
import { expect } from 'chai';

describe('Promise error handling', () => {
  it('should resolve without error', (done: (err?: Error) => void) => {
    const asyncOperation = (): Promise<number> => Promise.resolve(42);
    asyncOperation()
      .then((result) => {
        done();
      })
      .catch(done);
  });
});
`,
        },
        // TypeScript: .subscribe({ error: done }) - done in error property
        {
          code: `
import { expect } from 'chai';

interface Observer<T> {
  next?: (value: T) => void;
  error?: (err: Error) => void;
  complete?: () => void;
}

declare const observable: { subscribe: (observer: Observer<number>) => void };

describe('Observable error handling with object syntax', () => {
  it('should complete without error using object subscription', (done: (err?: Error) => void) => {
    observable.subscribe({
      next: (value) => {},
      error: done,
      complete: () => { done(); }
    });
  });
});
`,
        },
        {
          code: `
import { expect as playwrightExpect, test } from '@playwright/test';
test('aliased expect import', async ({ page }) => {
  await playwrightExpect(page.locator('div')).toBeVisible();
});
`,
        },
        {
          code: `
import { expect, test } from '@playwright/test';
import { expect as playwrightExpect } from '@playwright/test';

test('member-based playwright expect entrypoints', async ({ page }) => {
  await test.expect.configure({ timeout: 1000 })(page.locator('div')).toBeVisible();
  await expect.configure({ timeout: 1000 })(page.locator('div')).toBeVisible();
  await playwrightExpect.soft(page.locator('div')).toBeVisible();
  await playwrightExpect.poll(() => 1).toBe(1);
  await playwrightExpect.configure({ timeout: 1000 })(page.locator('div')).toBeVisible();
});
`,
        },
      ],
      invalid: [
        {
          code: `
import request from 'supertest';

describe('typed Supertest requests without assertions', () => {
  it('only sends a body', async () => {
    await request(app).post('/foo').send({ a: 1 });
  });

  it('only sets a header', async () => {
    await request(app).get('/foo').set('Authorization', 'token');
  });
});
`,
          errors: 2,
        },
        {
          code: `
import test from 'node:test';
import '@angular/common/http/testing';

class HttpTestingController {
  expectNone() {}
}

test('does not recognize non-Angular HTTP mock methods', () => {
  new HttpTestingController().expectNone();
});
`,
          errors: 1,
        },
        {
          code: `
import test from 'node:test';
import { HttpTestingController } from '@angular/common/http/testing';

declare const httpMock: HttpTestingController;

test('does not recognize HttpTestingController.match as an assertion', () => {
  httpMock.match();
});
`,
          errors: 1,
        },
        {
          code: `
import test from 'node:test';
import { startVitest } from 'vitest/node';

test('does not treat a typed shadowed context name as an assertion', t => {
  (() => {
    const t = { assert: { ok() {} } };
    t.assert.ok(startVitest);
  })();
});
`,
          errors: 1,
        },
        {
          code: `
import { test } from 'vitest';

test('logging to stdout', () => {
  console.log('log with trace');
  console.info('info with trace');
  console.debug('debug with trace');
  console.dir({ hello: 'from dir with trace' });
  console.warn('warn with trace');
  console.assert(false, 'assert with trace');
  console.error('error with trace');
  console.trace('trace with trace');
});
`,
          errors: 1,
        },
        {
          code: `
import test from 'node:test';
import { Template } from 'aws-cdk-lib/assertions';

test('does not treat Template setup as an assertion', () => {
  Template.fromStack({});
});
`,
          errors: 1,
        },
        {
          code: `
import test from 'node:test';
import { Template } from 'aws-cdk-lib/assertions';

test('does not treat AWS CDK template query APIs as assertions', () => {
  Template.fromJSON({}).findResources('AWS::S3::Bucket');
  Template.fromString('{}').toJSON();
  Template.fromStack({}).getResourceId('AWS::S3::Bucket');
});
`,
          errors: 1,
        },
        {
          code: `
import test from 'node:test';
import { Match } from 'aws-cdk-lib/assertions';

class Template {
  static fromStack(stack: unknown) {
    return new Template();
  }
  hasResourceProperties(type: string, props: unknown) {}
}

test('does not treat a local Template look-alike as an assertion', () => {
  Template.fromStack({}).hasResourceProperties('AWS::S3::Bucket', {});
});
`,
          errors: 1,
        },
        {
          code: `
import test from 'node:test';
import assert from 'node:assert/strict';

test('has no assertions', () => {
  const x = 1 + 2;
});
`,
          errors: 1,
        },
        {
          code: `
import { test } from 'uvu';
import assert from 'uvu/assert';

test('native uvu tests without assertions are reported', () => {
  const value = 1 + 2;
});
`,
          errors: 1,
        },
        {
          code: `
import { describe, it } from 'node:test';
import assert from 'uvu/assert';

describe('typed unknown uvu assert methods', () => {
  it('raises when the method is outside the whitelist', () => {
    assert.custom('ready');
  });
});
`,
          errors: 1,
        },
        {
          code: `
import { describe, it } from 'node:test';
import assert from 'uvu/assert';

describe('typed chained unknown uvu assert methods', () => {
  it('raises when a whitelisted method has an unknown chained member', () => {
    assert.equal.custom('ready');
  });
});
`,
          errors: 1,
        },
        {
          code: `
import { describe, it } from 'node:test';
import assert from 'uvu/assert';

describe('typed unsupported uvu negated assert forms', () => {
  it('raises when the negated method is outside the documented API', () => {
    assert.not.is('actual', 'expected');
  });
});
`,
          errors: 1,
        },
        {
          code: `
import { describe, it } from 'node:test';
import assert from 'uvu/assert';

describe('typed unsupported uvu negated assert forms', () => {
  it('raises when the negated method is outside the documented API', () => {
    assert.not.unreachable('unexpected');
  });
});
`,
          errors: 1,
        },
        {
          code: `
import { expect, test } from '@playwright/test';

test('typed bare expect.poll does not assert', async () => {
  await expect.poll(() => 'ready');
});
`,
          errors: 1,
        },
        {
          code: `
import test from 'node:test';
import assert from 'node:assert/strict';

type AssertionHelper = (actual: unknown, expected: unknown) => void;

declare const actual: unknown;
declare const expected: unknown;

const check: AssertionHelper = () => {};

test('has no helper assertion', () => {
  check(actual, expected);
});
`,
          errors: 1,
        },
        {
          code: `
import test from 'node:test';
import assert from 'node:assert/strict';

type AssertionHelper = (actual: unknown, expected: unknown) => void;

declare const actual: unknown;
declare const expected: unknown;

const helpers: { check: AssertionHelper } = {
  check: (actual, expected) => {
    assert.deepEqual(actual, expected);
  },
};
helpers.check = () => {};

test('has no helper assertion', () => {
  helpers.check(actual, expected);
});
`,
          errors: 1,
        },
        {
          code: `
import test from 'node:test';
import assert from 'node:assert/strict';

type AssertionHelper = (actual: unknown, expected: unknown) => void;

declare const actual: unknown;
declare const expected: unknown;

let check: AssertionHelper = (actual, expected) => {
  assert.deepEqual(actual, expected);
};
check = () => {};

test('has no helper assertion', () => {
  check(actual, expected);
});
`,
          errors: 1,
        },
        {
          code: `
import test from 'node:test';
import assert from 'node:assert/strict';

test('has no assertions', async () => {
  await import('./helper');
});
`,
          errors: 1,
        },
        {
          code: `
import { expect } from 'chai';

declare global {
  interface Object {
    should: any;
  }
}

describe('typed bare should access', () => {
  it('should raise when should is not extended', () => {
    const user = {};
    user.should;
  });
});
`,
          errors: 1,
        },
        {
          code: `
import { expect } from 'chai';

declare global {
  interface Object {
    should: any;
  }
}

describe('typed incomplete should chains', () => {
  it('should raise when should only has a language chain', () => {
    const value = true;
    value.should.to.be;
  });
});
`,
          errors: 1,
        },
        {
          code: `
import { expect } from 'chai';

declare global {
  interface Object {
    should: any;
  }
}

describe('typed unknown should chains', () => {
  it('should raise when should ends with an unknown property', () => {
    const helper = {};
    helper.should.eventually;
  });
});
`,
          errors: 1,
        },
        {
          code: `
import { expect } from 'chai';

declare global {
  interface Object {
    should: any;
  }
}

describe('typed terminal should chains with extra properties', () => {
  it('should raise when a terminal property is extended', () => {
    const helper = {};
    helper.should.exist.and;
  });
});
`,
          errors: 1,
        },
        {
          code: `
import { expect } from 'vitest';

describe('typed unrelated should chains', () => {
  it('should raise when should is not from chai', () => {
    const helper = { should: { eventually: () => {} } };
    helper.should.eventually();
  });
});
`,
          errors: 1,
        },
      ],
    });
  });

  it('recognizes only proven local Supertest request factories', () => {
    const testCase = (
      factory: string,
      body = "await http().post('/items').send({}).expect(401);",
    ) => supertestFactoryTestCase(factory, body);
    const validFactories = [
      'const http = () => request(app);',
      "import { agent } from 'supertest'; const http = () => agent(app);",
      "import { agent as createAgent } from 'supertest'; const http = () => createAgent(app);",
      "import { 'agent' as createAgent } from 'supertest'; const http = () => createAgent(app);",
      "import * as namespace from 'supertest'; const http = () => namespace(app);",
      'const http = function () { return request(app); };',
      'function http() { return request(app); }',
      'let http = () => request(app);',
      "const http = () => require('supertest')(app);",
      "const client = require('supertest'); const http = () => client(app);",
      'const http = server => request(app);',
      'const factory = () => request(app); const http = () => factory();',
    ];
    const invalidCases = [
      ...[
        'const http = () => request.agent(app);',
        "import { agent } from 'supertest'; agent = fakeAgent; const http = () => agent(app);",
        "import { agent } from 'other-client'; const http = () => agent(app);",
        "import agent from 'supertest.agent'; const http = () => agent(app);",
        "import { 'agent' as createAgent } from 'supertest.agent'; const http = () => createAgent(app);",
        "import { 'other' as value } from 'supertest'; const http = () => value(app);",
      ].map(factory => ({ name: factory, code: testCase(factory) })),
      {
        name: 'rejects an agent request with a plugin',
        code: testCase(
          "import { agent } from 'supertest'; const http = () => agent(app);",
          "await http().get('/items').use(plugin).expect(200);",
        ),
      },
      {
        name: 'rejects an agent request without an assertion',
        code: testCase(
          "import { agent } from 'supertest'; const http = () => agent(app);",
          "await http().get('/items');",
        ),
      },
      {
        name: 'rejects an object-shaped fake request',
        code: testCase(
          'const http = () => ({ post: () => ({ send: () => ({ expect: () => undefined }) }) });',
        ),
      },
      {
        name: 'rejects a factory shadowed by a fake factory',
        code: testCase(
          'const http = () => request(app);',
          "const http = () => fakeRequest(app); await http().get('/items').expect(401);",
        ),
      },
      {
        name: 'rejects a reassigned arrow factory',
        code: testCase('let http = () => request(app); http = () => fakeRequest(app);'),
      },
      {
        name: 'rejects a reassigned function factory',
        code: testCase('function http() { return request(app); } http = () => fakeRequest(app);'),
      },
      {
        name: 'rejects an async factory',
        code: testCase('const http = async () => request(app);'),
      },
      {
        name: 'rejects a generator factory',
        code: testCase('function* http() { return request(app); }'),
      },
      {
        name: 'rejects an aliased factory',
        code: testCase('const factory = () => request(app); const http = factory;'),
      },
      {
        name: 'rejects a factory used as a property',
        code: testCase(
          'const client = { http: () => request(app) };',
          "await client.http().get('/items').expect(401);",
        ),
      },
      {
        name: 'rejects conditional factory returns',
        code: testCase(
          'function http() { if (flag) return request(app); return fakeRequest(app); }',
        ),
      },
      {
        name: 'rejects a factory with setup statements',
        code: testCase('function http() { log(); return request(app); }'),
      },
      {
        name: 'rejects a factory with multiple returns',
        code: testCase('function http() { return request(app); return fakeRequest(app); }'),
      },
      {
        name: 'rejects a request chain that uses a plugin',
        code: testCase(
          'const http = () => request(app); const plugin = req => { req.expect = () => req; };',
          "await http().get('/items').use(plugin).expect(401);",
        ),
      },
      {
        name: 'rejects a bare expect member',
        code: testCase('const http = () => request(app);', "await http().get('/items').expect;"),
      },
      {
        name: 'rejects a computed HTTP method name',
        code: testCase(
          'const http = () => request(app);',
          "await http()[method]('/items').expect(401);",
        ),
      },
      {
        name: 'rejects a chain with only one method',
        code: testCase('const http = () => request(app);', 'await http().expect(401);'),
      },
      {
        name: 'rejects a shadowed require loader',
        code: testCase(
          `
const require = () => () => ({ get: () => ({ expect: () => undefined }) });
const http = () => require('supertest')(app);
`,
          "await http().get('/items').expect(401);",
        ),
      },
      {
        name: 'rejects a parameter require loader',
        code: `
import { it } from 'node:test';
import request from 'supertest';
function register(require) {
  const http = () => require('supertest')(app);
  it('does not resolve a parameter loader', async () => {
    await http().get('/items').expect(401);
  });
}
register(fakeLoader);
`,
      },
      {
        name: 'rejects a shadowed require client',
        code: testCase(
          `
const require = () => () => ({ get: () => ({ expect: () => undefined }) });
const client = require('supertest');
const http = () => client(app);
`,
          "await http().get('/items').expect(401);",
        ),
      },
      {
        name: 'rejects a reassigned require loader',
        code: testCase(
          `
require = fakeLoader;
const http = () => require('supertest')(app);
`,
          "await http().get('/items').expect(401);",
        ),
      },
      {
        name: 'rejects a reassigned require client',
        code: testCase(
          `
require = fakeLoader;
const client = require('supertest');
const http = () => client(app);
`,
          "await http().get('/items').expect(401);",
        ),
      },
      {
        name: 'rejects an aliased Supertest import',
        code: testCase('const client = request; const http = () => client(app);'),
      },
      {
        name: 'rejects an overwritten Supertest require binding',
        code: `
import { it } from 'node:test';
let request = require('supertest');
request = fakeRequest;
const http = () => request(app);
it('does not resolve an overwritten request binding', async () => {
  await http().get('/items').expect(401);
});
`,
      },
      {
        name: 'rejects a request without an assertion',
        code:
          testCase('const http = () => request(app);') +
          `
it('only sends a request from the same factory', async () => {
  await http().post('/items').send({});
});
`,
      },
    ];
    for (const Tester of [DefaultParserRuleTester, NoTypeCheckingRuleTester, RuleTester]) {
      new Tester().run(`Local Supertest factories (${Tester.name})`, rule, {
        valid: [
          ...validFactories.map(factory => ({ name: factory, code: testCase(factory) })),
          ...[
            "await http(app).get('/items').expect(401);",
            "await http()['get']('/items').expect(401);",
            "await http().get('/items')['expect'](401);",
          ].map(body => ({ code: testCase('const http = () => request(app);', body) })),
          {
            name: 'uses a writable global require without changing it',
            code: testCase("const http = () => require('supertest')(app);"),
            languageOptions: { globals: { require: 'writable' } },
          },
        ],
        invalid: [
          ...invalidCases.map(({ name, code }) => ({ name, code, errors: 1 })),
          {
            name: 'rejects optional chaining on the HTTP method',
            code: testCase(
              'const http = () => request(app);',
              "await http()?.post('/items').expect(401);",
            ),
            errors: 1,
          },
          {
            name: 'rejects an optional intermediate call',
            code: testCase(
              'const http = () => request(app);',
              "await http().get?.('/items').expect(401);",
            ),
            errors: 1,
          },
          {
            name: 'rejects optional factory calls',
            code: testCase(
              'const http = () => request(app);',
              "await http?.().get('/items').expect(401);",
            ),
            errors: 1,
          },
          {
            name: 'rejects an undeclared factory',
            code: testCase('', "await http().get('/items').expect(401);"),
            errors: 1,
          },
          {
            name: 'rejects a redeclared var factory',
            code: testCase('var http = () => request(app); var http = () => request(app);'),
            errors: 1,
          },
          {
            name: 'rejects a factory with an empty return',
            code: testCase('function http() { return; }'),
            errors: 1,
          },
          {
            name: 'rejects a destructured Supertest require',
            code: `
import { it } from 'node:test';
const { request } = require('supertest');
const http = () => request(app);
it('checks the response', async () => {
  await http().get('/items').expect(401);
});
`,
            errors: 1,
          },
          {
            name: 'rejects a reassigned require loader with writable require',
            code: testCase("require = fakeLoader; const http = () => require('supertest')(app);"),
            languageOptions: { globals: { require: 'writable' } },
            errors: 1,
          },
        ],
      });
    }
  });

  it('accepts TypeScript wrappers only around proven local Supertest calls', () => {
    const testCase = (factory: string, body = "await http().get('/items').expect(200);") =>
      supertestFactoryTestCase(factory, body);
    const valid = [
      testCase('function http(): any { return request(app); }'),
      testCase(
        "import { agent } from 'supertest'; const http = (): request.SuperAgentTest => agent(app);",
      ),
      testCase('const http = () => request(app) as any;'),
      testCase('const http = () => request(app) satisfies any;'),
      testCase('const http = () => (request as any)(app);'),
      testCase('const http = () => (request satisfies any)(app);'),
      testCase('const http = () => (request! as any)(app);'),
      testCase('const http = () => request(app)!;'),
      testCase('const http = () => request(app);', "await http()!.get('/items').expect(200);"),
      testCase(
        'const http = () => request(app);',
        "await ((http as any)() as any).get('/items')!.expect(200);",
      ),
      testCase(
        'const http = () => request(app);',
        "await ((http() satisfies any).get('/items').expect as any)(200);",
      ),
      testCase(
        'const http = () => request(app) as any;',
        "await http()!['get']('/items').expect(200);",
      ),
    ];
    const invalid = [
      {
        name: 'rejects a cast fake request',
        code: testCase('const http = () => fakeRequest(app) as any;'),
      },
      {
        name: 'rejects a cast fake request callee',
        code: testCase('const http = () => (fakeRequest as any)(app);'),
      },
      {
        name: 'rejects a cast object-shaped fake request',
        code: testCase('const http = () => ({ get: () => ({ expect: () => {} }) }) as any;'),
      },
      {
        name: 'rejects a reassigned factory with a cast return',
        code: testCase('let http = () => request(app) as any; http = () => fakeRequest(app);'),
      },
      {
        name: 'rejects a wrapped plugin call',
        code: testCase(
          'const http = () => request(app) as any;',
          "await (http() as any).get('/items').use(plugin)!.expect(200);",
        ),
      },
      {
        name: 'rejects an optional call with a cast return',
        code: testCase(
          'const http = () => request(app) as any;',
          "await http()?.get('/items').expect(200);",
        ),
      },
      {
        name: 'rejects a TypeScript import-equals factory',
        code: testCase("import client = require('supertest'); const http = () => client(app);"),
      },
    ];

    new NoTypeCheckingRuleTester().run(
      'Local Supertest factory with a TypeScript type assertion',
      rule,
      {
        valid: [
          { code: testCase('const http = () => <any>request(app);'), filename: 'supertest.ts' },
        ],
        invalid: [],
      },
    );

    for (const Tester of [NoTypeCheckingRuleTester, RuleTester]) {
      new Tester().run(`Typed local Supertest factories (${Tester.name})`, rule, {
        valid: valid.map(code => ({ code })),
        invalid: invalid.map(test => ({ ...test, errors: 1 })),
      });
    }
  });
  it('recognizes the Supertest assertion declaration through receiver types', () => {
    const fixtureDir = join(import.meta.dirname, 'fixtures', 'supertest-types');
    new RuleTester({ parserOptions: { project: join(fixtureDir, 'tsconfig.json') } }).run(
      'Typed Supertest receivers',
      rule,
      {
        valid: [
          {
            filename: join(fixtureDir, 'placeholder.ts'),
            code: supertestFactoryTestCase(
              "import type { Test } from 'supertest'; function check(req: Test) { req.expect(404); }",
              "check(request(app).get('/items'));",
            ),
          },
          {
            filename: join(fixtureDir, 'placeholder.ts'),
            code: supertestFactoryTestCase(
              "const read = (route: string) => (id: string) => request(app).get(route + '/' + id);",
              "await read('/items')('x').expect(404);",
            ),
          },
          {
            filename: join(fixtureDir, 'placeholder.ts'),
            code: supertestFactoryTestCase(
              "function read(id: string) { const url = '/items/' + id; return request(app).get(url); }",
              "await read('x').expect(404);",
            ),
          },
        ],
        invalid: [
          {
            filename: join(fixtureDir, 'placeholder.ts'),
            code: supertestFactoryTestCase(
              "const read = () => request(app).get('/items').use(plugin);",
              'await read().expect(404);',
            ),
            errors: 1,
          },
          {
            filename: join(fixtureDir, 'placeholder.ts'),
            code: supertestFactoryTestCase(
              'const http = () => request(app);',
              "await http()?.get('/items').expect(404);",
            ),
            errors: 1,
          },
          {
            filename: join(fixtureDir, 'placeholder.ts'),
            code: supertestFactoryTestCase(
              'function check(req: { expect(status: number): void }) { req.expect(404); }',
              'check({ expect: () => {} });',
            ),
            errors: 1,
          },
          {
            filename: join(fixtureDir, 'placeholder.ts'),
            code: supertestFactoryTestCase(
              "const read = (route: string) => (id: string) => request(app).get(route + '/' + id);",
              "await read('/items')('x');",
            ),
            errors: 1,
          },
        ],
      },
    );
  });

  it('follows Supertest values through local helper returns and arguments', () => {
    const valid = [
      supertestFactoryTestCase(
        "const add = (id, body) => request(app).post('/items/' + id).send(body);",
        "await add('x', {}).expect(404);",
      ),
      supertestFactoryTestCase(
        "const list = (qs = '') => request(app).get('/items' + qs).set('tenantid', t);",
        "await list('?cursor=bad').expect(400);",
      ),
      supertestFactoryTestCase(
        "function postTransition(id, body) { return request(app).post('/items/' + id).send(body); }",
        "await postTransition('x', {}).expect(404);",
      ),
      supertestFactoryTestCase(
        '',
        "const add = id => request(app).post('/items/' + id); await add('x').expect(404);",
      ),
      supertestFactoryTestCase(
        'const post = url => request(app).post(url);',
        "const req = post('/items'); const alias = req; await alias.send({}).expect(404);",
      ),
      supertestFactoryTestCase(
        "const asUser = (req, status) => req.set('authorization', tok).expect(status);",
        "await asUser(request(app).get('/items/x'), 404);",
      ),
      supertestFactoryTestCase(
        "function asUser(req, status) { return req.set('authorization', tok).expect(status); }",
        "await asUser(request(app).get('/items/x'), 404);",
      ),
      supertestFactoryTestCase(
        'function check(req) { req.expect(404); }',
        "check(request(app).get('/items'));",
      ),
      supertestFactoryTestCase(
        "const withHeader = req => req.set('tenantid', t);",
        "await withHeader(request(app).get('/items')).expect(400);",
      ),
      supertestFactoryTestCase(
        '',
        "for (const method of ['post', 'put', 'patch', 'delete']) { await request(app)[method]('/items').expect(404); }",
      ),
    ];
    const invalid = [
      supertestFactoryTestCase(
        "const add = id => request(app).get('/items/' + id);",
        "await add('x');",
      ),
      supertestFactoryTestCase(
        'const check = req => req.expect(404);',
        "await check(fakeRequest(app).get('/items'));",
      ),
      supertestFactoryTestCase(
        'const check = req => req.expect(404);',
        'await check(request(app));',
      ),
      supertestFactoryTestCase(
        'function check(req) { req = fakeRequest(app); return req.expect(404); }',
        "await check(request(app).get('/items'));",
      ),
      supertestFactoryTestCase(
        'const check = (req, _ = (req = fakeRequest(app))) => req.expect(404);',
        "await check(request(app).get('/items'));",
      ),
      supertestFactoryTestCase(
        'const pass = req => req;',
        "await pass(fakeRequest(app)).get('/items').expect(404);",
      ),
      supertestFactoryTestCase(
        'function http() { request(app); }',
        "await http().get('/items').expect(404);",
      ),
      supertestFactoryTestCase(
        'const check = (unused, req) => req.expect(404);',
        "check(...[], request(app).get('/items'));",
      ),
      supertestFactoryTestCase(
        "const post = () => request(app).post('/items'); const previous = post().expect(404);",
        'await previous.send({});',
      ),
      supertestFactoryTestCase(
        'const http = () => http();',
        "await http().get('/items').expect(404);",
      ),
      supertestFactoryTestCase(
        'const first = () => second(); const second = () => first();',
        "await first().get('/items').expect(404);",
      ),
      supertestFactoryTestCase(
        "const post = () => request(app).post('/items').use(plugin);",
        'await post().expect(404);',
      ),
      supertestFactoryTestCase(
        "const post = () => request(app).post('/items');",
        'let req = post(); req = fakeRequest(app); await req.expect(404);',
      ),
      supertestFactoryTestCase(
        'const check = req => req.expect(404);',
        "await check(request(app).get('/items'));",
      ) + "it('unrelated receiver', () => { check(fakeRequest(app)); });",
      "import { it } from 'node:test'; import request from 'supertest'; const check = req => req.expect(404);" +
        "it('unrelated receiver first', () => { check(fakeRequest(app)); });" +
        "it('real receiver second', () => { check(request(app).get('/items')); });",
    ];
    for (const Tester of [DefaultParserRuleTester, NoTypeCheckingRuleTester, RuleTester]) {
      new Tester().run(`Supertest helper values (${Tester.name})`, rule, {
        valid: valid.map(code => ({ code })),
        invalid: invalid.map(code => ({ code, errors: 1 })),
      });
    }
  });
});
