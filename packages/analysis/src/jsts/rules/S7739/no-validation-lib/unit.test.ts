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
import { rule } from '../rule.js';
import { join } from 'node:path/posix';
import {
  DefaultParserRuleTester,
  NoTypeCheckingRuleTester,
} from '../../../../../tests/jsts/tools/testers/rule-tester.js';
import { describe, it } from 'node:test';

const TEST_FILENAME = 'filename.js';
const TS_TEST_FILENAME = 'filename.ts';
const NO_THENABLE_OBJECT_ERROR = 'no-thenable-object';
const NO_THENABLE_CLASS_ERROR = 'no-thenable-class';

describe('S7739', () => {
  const dirname = join(import.meta.dirname, 'fixtures');
  process.chdir(dirname); // change current working dir to avoid the package.json lookup going up the tree
  const ruleTester = new DefaultParserRuleTester();
  const tsRuleTester = new NoTypeCheckingRuleTester();
  const testFilePath = join(dirname, TEST_FILENAME);
  const tsTestFilePath = join(dirname, TS_TEST_FILENAME);
  it('S7739 in a project without a validation library dependency', () => {
    ruleTester.run('S7739 in a project without a validation library dependency', rule, {
      valid: [
        {
          code: `const obj = { foo: 'bar' };`,
          filename: testFilePath,
        },
        {
          code: `import { dialects } from '@cucumber/gherkin'; const indentation = { Feature: 0, given: 2, when: 2, then: 2 };`,
          filename: testFilePath,
        },
        {
          code: `import { dialects } from '@cucumber/gherkin'; const indentation = { ...defaults, Feature: 0, given: 2, when: 2, then: 2 };`,
          filename: testFilePath,
        },
        // False Positive Pattern 1: Prototype extension with then method
        // This is a custom Promise-like implementation that extends Promise.prototype
        // and implements then() for Promise interoperability.
        {
          code: `
          function ReactPromise(status, value, reason) {
            this.status = status;
            this.value = value;
            this.reason = reason;
          }
          ReactPromise.prototype = Object.create(Promise.prototype);
          ReactPromise.prototype.then = function (resolve, reject) {
            switch (this.status) {
              case 'fulfilled':
                if (typeof resolve === 'function') {
                  resolve(this.value);
                }
                break;
            }
            return this;
          };
        `,
          filename: testFilePath,
        },
        // False Positive Pattern 2: RHS delegation with bind
        // This pattern makes an object awaitable by delegating to a real Promise's then method.
        {
          code: `
          const promise = new Promise((resolve) => resolve('ready'));
          const result = { data: 'some data' };
          result.then = promise.then.bind(promise);
        `,
          filename: testFilePath,
        },
        // False Positive Pattern 3: RHS delegation directly to another object's then
        // Similar to jQuery's readyList pattern
        {
          code: `
          const readyList = Promise.resolve('ready');
          const result = {};
          result.then = readyList.then;
        `,
          filename: testFilePath,
        },
        // False Positive Pattern 4: Deferred class with then method
        // This is a Deferred pattern implementation (like jQuery.Deferred)
        {
          code: `
          function Deferred() {
            this.callbacks = [];
            this.resolved = false;
            this.value = undefined;
          }
          Deferred.prototype.then = function(onFulfilled, onRejected) {
            if (this.resolved) {
              onFulfilled && onFulfilled(this.value);
            } else {
              this.callbacks.push({ onFulfilled, onRejected });
            }
            return this;
          };
        `,
          filename: testFilePath,
        },
        // False Positive Pattern 5: Class/function named "Promise" with then method
        // This is a Promise polyfill/implementation
        {
          code: `
          function Promise(executor) {
            this.state = 'pending';
            this.value = undefined;
            this.handlers = [];
          }
          Promise.prototype.then = function(onFulfilled, onRejected) {
            if (this.state === 'fulfilled') {
              onFulfilled && onFulfilled(this.value);
            }
            return this;
          };
        `,
          filename: testFilePath,
        },
        // False Positive Pattern 5b: Function expression assigned to Promise
        {
          code: `
          const Promise = function(executor) {
            this.state = 'pending';
            this.then = function(onFulfilled) {
              this.onFulfilled = onFulfilled;
            };
          };
        `,
          filename: testFilePath,
        },
        // False Positive Pattern 5d: Assignment expression to Promise
        {
          code: `
          let Promise;
          Promise = function(executor) {
            this.state = 'pending';
            this.then = function(onFulfilled) {
              this.onFulfilled = onFulfilled;
            };
          };
        `,
          filename: testFilePath,
        },
        // False Positive Pattern 5c: Arrow function assigned to Deferred
        {
          code: `
          const Deferred = () => {
            return {
              then: function(callback) { this.callback = callback; }
            };
          };
        `,
          filename: testFilePath,
        },
        // False Positive Pattern 5c-1: A named Deferred function can directly return a thenable
        {
          code: `
          function Deferred() {
            return { then: function () {} };
          }
        `,
          filename: testFilePath,
        },
        // False Positive Pattern 5c-1a: a named Deferred can define then with a descriptor
        {
          code: `
          function Deferred() {
            Object.defineProperty(this, 'then', { value: function () {} });
          }
        `,
          filename: testFilePath,
        },
        // False Positive Pattern 5c-1b: a named Promise class can define an instance then method
        {
          code: `
          class Promise {
            then() {}
          }
        `,
          filename: testFilePath,
        },
        // False Positive Pattern 5c-2: a named Deferred factory can return a const result
        {
          code: `
          function Deferred() {
            const result = { then: function () {} };
            return result;
          }
        `,
          filename: testFilePath,
        },
        // False Positive Pattern 5c-3: a block-scoped const can be returned by Deferred
        {
          code: `
          function Deferred(enabled) {
            if (enabled) {
              const result = { then: function () {} };
              return result;
            }
            return {};
          }
        `,
          filename: testFilePath,
        },
        // False Positive Pattern 5e: Function expression assigned to a namespaced Deferred
        // property (e.g. jQuery-style `ns.Deferred = function () {...}`), rather than a bare
        // declaration name.
        {
          code: `
          ns.Deferred = function () {
            this.then = function (resolve, reject) {
              return this._promise.then(resolve, reject);
            };
          };
        `,
          filename: testFilePath,
        },
        // False Positive Pattern 5e-1: a namespaced Deferred can define then with a descriptor
        {
          code: `
          ns.Deferred = function () {
            Object.defineProperty(this, 'then', { value: function (resolve) { resolve(); } });
          };
        `,
          filename: testFilePath,
        },
        // False Positive Pattern 5e-2: Reflect.defineProperty uses the same descriptor shape
        {
          code: `
          ns.Promise = function () {
            Reflect.defineProperty(this, 'then', { value: () => {} });
          };
        `,
          filename: testFilePath,
        },
        // False Positive Pattern 5e-3: quoted and computed-literal descriptor value keys are
        // equivalent
        {
          code: `
          ns.Deferred = function () {
            Object.defineProperty(this, 'then', { 'value': function () {} });
            Reflect.defineProperty(this, 'then', { ['value']: () => {} });
          };
        `,
          filename: testFilePath,
        },
        // False Positive Pattern 5f: Class expression assigned to a namespaced Promise property
        {
          code: `
          ns.Promise = class {
            then(resolve, reject) {
              return this._promise.then(resolve, reject);
            }
          };
        `,
          filename: testFilePath,
        },
        // False Positive Pattern 5f-1: Constructor assignment on a namespaced Deferred class
        {
          code: `
          ns.Deferred = class {
            constructor() {
              this.then = function (resolve, reject) {
                return this._promise.then(resolve, reject);
              };
            }
          };
        `,
          filename: testFilePath,
        },
        // False Positive Pattern 5f-3: A named Deferred class can return a thenable from an instance method
        {
          code: `
          class Deferred {
            promise() {
              return { then: function () {} };
            }
          }
        `,
          filename: testFilePath,
        },
        // False Positive Pattern 5f-2: An outer static method does not change an inner Promise class
        {
          code: `
          class Outer {
            static initialize() {
              ns.Promise = class Promise {
                then() {}
              };
            }
          }
        `,
          filename: testFilePath,
        },
        // False Positive Pattern 5g: Arrow assigned to a namespaced Promise property
        {
          code: `
          exports.Promise = () => ({
            then: function (resolve, reject) {
              return this._promise.then(resolve, reject);
            },
          });
        `,
          filename: testFilePath,
        },
        // False Positive Pattern 5h: Nested arrows retain a Deferred function's lexical this
        {
          code: `
          ns.Deferred = function () {
            const initialize = () => {
              this.then = function (resolve, reject) {
                return this._promise.then(resolve, reject);
              };
            };
            initialize();
          };
        `,
          filename: testFilePath,
        },
        // False Positive Pattern 5i: Nested arrows retain a factory's this in descriptor calls
        {
          code: `
          ns.Deferred = function () {
            const initialize = () => {
              Object.defineProperty(this, 'then', { value: function () {} });
            };
            initialize();
          };
        `,
          filename: testFilePath,
        },
        // False Positive Pattern 5j: Reflect descriptors have the same lexical-this behavior
        {
          code: `
          ns.Promise = function () {
            const initialize = () => {
              Reflect.defineProperty(this, 'then', { value: () => {} });
            };
            initialize();
          };
        `,
          filename: testFilePath,
        },
        // False Positive Pattern 6: Object with then AND catch methods
        // Having both then and catch methods indicates an intentional thenable implementation.
        {
          code: `
          const thenable = {
            value: null,
            error: null,
            then: function(onFulfilled, onRejected) {
              if (this.error) {
                onRejected && onRejected(this.error);
              } else {
                onFulfilled && onFulfilled(this.value);
              }
              return this;
            },
            catch: function(onRejected) {
              if (this.error) {
                onRejected(this.error);
              }
              return this;
            }
          };
        `,
          filename: testFilePath,
        },
        // False Positive Pattern 6b: Object with then AND finally methods
        // Having both then and finally methods also indicates an intentional thenable implementation.
        {
          code: `
          const thenable = {
            value: null,
            then: function(onFulfilled, onRejected) {
              onFulfilled && onFulfilled(this.value);
              return this;
            },
            finally: function(onFinally) {
              onFinally && onFinally();
              return this;
            }
          };
        `,
          filename: testFilePath,
        },
        // False Positive Pattern 7: Arrow function delegating to promise.then()
        // This is the ant-design pattern where an arrow function wraps a Promise delegation.
        {
          code: `
          const closePromise = new Promise(resolve => resolve(true));
          const result = () => {};
          result.then = (filled, rejected) => closePromise.then(filled, rejected);
        `,
          filename: testFilePath,
        },
        // Interface shape descriptor: 'then' as a type reference, not a function
        {
          code: `
          const connectionInterface = {
            open: Function,
            send: Function,
            then: Function,
            close: Function,
          };
        `,
          filename: testFilePath,
        },
        // JSON Schema {if, then} conditional construct
        {
          code: `
          const schema = {
            allOf: [
              {
                if: { properties: { group: { const: 'platform' } } },
                then: { properties: { visibility: { enum: ['private', 'shared'] } }, required: ['visibility'] },
              },
            ],
          };
        `,
          filename: testFilePath,
        },
        {
          code: `const schema = { if: {}, ...extra, then: {} };`,
          filename: testFilePath,
        },
        {
          code: `const schema = { if: {}, then: {}, ...extra, then: 2 };`,
          filename: testFilePath,
        },
        ...[
          `const schema = { if: {}, then: {}, ...{ description: 'details' } };`,
          `const key = 'description'; const schema = { if: {}, then: {}, ...{ [key]: 'details' } };`,
          `const schema = { if: {}, then: {}, set then(value) {} };`,
          `const schema = { if: {}, then: {}, ...extra, set then(value) {} };`,
          `const schema = { if: {}, then: {}, get then() { return callback; }, then: callback, set then(value) {} };`,
        ].map(code => ({ code, filename: testFilePath })),
        {
          code: `const schema = { if: {}, then: {}, [key]: callback, ['then']: {} };`,
          filename: testFilePath,
        },
        {
          code: `const KEY = 'then'; const schema = { if: {}, then: {}, ...extra, [KEY]: {} };`,
          filename: testFilePath,
        },
        {
          code: `const KEY = 'other'; const schema = { if: {}, then: {}, [KEY]: callback };`,
          filename: testFilePath,
        },
        {
          code: `const schema = { if: {}, then: {}, then() {}, catch() {} };`,
          filename: testFilePath,
        },
        // JSON Schema {if, then, else} conditional construct
        {
          code: `
          const schema = {
            allOf: [
              {
                if: { properties: { animal: { const: 'Cat' } } },
                then: { properties: { food: { enum: ['meat', 'grass', 'fish'] } }, required: ['food'] },
                else: { properties: { food: { enum: ['worm', 'plankton'] } }, required: ['food'] },
              },
            ],
          };
        `,
          filename: testFilePath,
        },
        // Multiple JSON Schema {if, then} conditionals in allOf
        {
          code: `
          const schema = {
            allOf: [
              {
                if: { properties: { type: { const: 'circle' } } },
                then: { properties: { radius: { type: 'number' } }, required: ['radius'] },
              },
              {
                if: { properties: { type: { const: 'rectangle' } } },
                then: { properties: { width: { type: 'number' }, height: { type: 'number' } }, required: ['width', 'height'] },
              },
            ],
          };
        `,
          filename: testFilePath,
        },
        // Explicit thenable contract: JSDoc @implements {IThenable<?>}
        {
          code: `
          /** @implements {IThenable<?>} */
          class CountingThenable {
            then(onResolve, onReject) {
              return onResolve('ready');
            }
          }
        `,
          filename: testFilePath,
        },
        // Explicit thenable contract: JSDoc @implements {Thenable<string>}
        {
          code: `
          /** @implements {Thenable<string>} */
          class CustomThenable {
            then(onResolve, onReject) {
              return onResolve('ready');
            }
          }
        `,
          filename: testFilePath,
        },
        // Explicit thenable contract on an exported class: the JSDoc precedes the
        // 'export' keyword, not the class declaration itself.
        {
          code: `
          /** @implements {IThenable<?>} */
          export class ExportedThenable {
            then(onResolve, onReject) {
              return onResolve('ready');
            }
          }
        `,
          filename: testFilePath,
        },
        // Explicit thenable contract on a class nested inside another class's method:
        // the inner class's own JSDoc is resolved independently of its enclosing scope
        // (the corresponding invalid case below covers the reverse: an outer class's
        // contract must not leak down to an unannotated inner class).
        {
          code: `
          class Outer {
            method() {
              /** @implements {IThenable<?>} */
              class Inner {
                then(onResolve) {
                  return onResolve(1);
                }
              }
              return Inner;
            }
          }
        `,
          filename: testFilePath,
        },
        // Explicit thenable contract with the bare contract name, no generic type argument.
        {
          code: `
          /** @implements {IThenable} */
          class BareThenable {
            then(onResolve, onReject) {
              return onResolve('ready');
            }
          }
        `,
          filename: testFilePath,
        },
        // Explicit thenable contract with a Closure-style nullability prefix ('!') before
        // the contract name. The word-boundary match must still find the name across it.
        {
          code: `
          /** @implements {!IThenable<?>} */
          class NonNullThenable {
            then(onResolve, onReject) {
              return onResolve('ready');
            }
          }
        `,
          filename: testFilePath,
        },
        // Explicit thenable contract on a default-exported class: the JSDoc precedes the
        // 'export default' keywords, not the class declaration itself.
        {
          code: `
          /** @implements {IThenable<?>} */
          export default class DefaultExportedThenable {
            then(onResolve, onReject) {
              return onResolve('ready');
            }
          }
        `,
          filename: testFilePath,
        },
        // Explicit thenable contract on a class field (PropertyDefinition), not a method.
        {
          code: `
          /** @implements {IThenable<?>} */
          class FieldThenable {
            then = (onResolve, onReject) => onResolve('ready');
          }
        `,
          filename: testFilePath,
        },
        // Two 'then'-named members (a get/set accessor pair) on one annotated class: both
        // reports must be suppressed by the same contract.
        {
          code: `
          /** @implements {IThenable<?>} */
          class AccessorThenable {
            get then() { return this._then; }
            set then(fn) { this._then = fn; }
          }
        `,
          filename: testFilePath,
        },
        // Explicit thenable contract with a quoted (statically-known) string key.
        {
          code: `
          /** @implements {IThenable<?>} */
          class QuotedKeyThenable {
            'then'(onResolve, onReject) {
              return onResolve('ready');
            }
          }
        `,
          filename: testFilePath,
        },
        // Explicit thenable contract on a class expression assigned to a variable: the
        // JSDoc precedes the 'const' declaration, not the 'class' keyword itself.
        {
          code: `
          /** @implements {IThenable<?>} */
          const AssignedThenable = class {
            then(onResolve, onReject) {
              return onResolve('ready');
            }
          };
        `,
          filename: testFilePath,
        },
        // Explicit thenable contract with a computed, statically-known key. Key resolution
        // itself is delegated entirely to the upstream unicorn rule (see isThenMemberKey),
        // so one representative computed shape is enough to cover this contract check.
        {
          code: `
          /** @implements {IThenable<?>} */
          class ComputedLiteralKeyThenable {
            ['then'](onResolve, onReject) {
              return onResolve('ready');
            }
          }
        `,
          filename: testFilePath,
        },
      ],
      invalid: [
        ...[
          `const schema = { if: {}, then: {}, ...extra };`,
          `const schema = { if: {}, then: {}, ...{ [key]: callback } };`,
          `const schema = { if: {}, then: {}, [key]: callback };`,
          `const schema = { if: {}, ['then']: {}, ...extra };`,
          `const schema = { if: {}, then: {}, ...extra, other: 1 };`,
          `const schema = { if: {}, then: {}, ...extra, inner: { if: {}, then: {} } };`,
          `const schema = { if: {}, then: {}, nested: { then: callback } };`,
          `const options = { then: 2, other: 3 };`,
          `const options = { ['then']: 2 };`,
          `const key = 'then'; const options = { [key]: 2 };`,
          `const options = { ...source, then: 2 };`,
          `const options = { [key]: callback, then: 2 };`,
          `const indentation = { Feature: 0, given: 2, when: 2, then: 2 };`,
          `import { dialects } from '@cucumber/gherkin'; const indentation = { Feature: 0, given: 2, then: 2 };`,
          `import { dialects } from '@cucumber/gherkin'; const indentation = { Feature: 0, given: 2, when: 2, then: 2, ...defaults };`,
          `import { dialects } from '@cucumber/gherkin'; const indentation = { Feature: 0, given: 2, when: 2, then: -2 };`,
          `const keywordIndent = { 'function': 1, 'then': 1, 'do': 1 };`,
          `function Promise() { return { then: 0 }; }`,
          `ns.Promise = function () { return { then: 0 }; };`,
          `ns.Promise = function () { const result = { then: 0 }; return result; };`,
        ].map(code => ({
          code,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        })),
        {
          code: `const schema = { if: {}, then: {}, get then() { return callback; }, set then(value) {} };`,
          filename: testFilePath,
          errors: [
            { messageId: NO_THENABLE_OBJECT_ERROR },
            { messageId: NO_THENABLE_OBJECT_ERROR },
            { messageId: NO_THENABLE_OBJECT_ERROR },
          ],
        },
        ...[
          `const schema = { if: {}, then: {}, ...{ then: callback } };`,
          `const schema = { if: {}, then: {}, set then(value) {}, ...extra };`,
        ].map(code => ({
          code,
          filename: testFilePath,
          errors: [
            { messageId: NO_THENABLE_OBJECT_ERROR },
            { messageId: NO_THENABLE_OBJECT_ERROR },
          ],
        })),
        {
          code: `const KEY = 'then'; const schema = { if: {}, then: {}, [KEY]: callback };`,
          filename: testFilePath,
          errors: [
            { messageId: NO_THENABLE_OBJECT_ERROR },
            { messageId: NO_THENABLE_OBJECT_ERROR },
          ],
        },
        {
          code: `const schema = { if: {}, then: {}, then: callback };`,
          filename: testFilePath,
          errors: [
            { messageId: NO_THENABLE_OBJECT_ERROR },
            { messageId: NO_THENABLE_OBJECT_ERROR },
          ],
        },
        {
          code: `const KEY = 'then'; const schema = { if: {}, [KEY]: {}, then: callback };`,
          filename: testFilePath,
          errors: [
            { messageId: NO_THENABLE_OBJECT_ERROR },
            { messageId: NO_THENABLE_OBJECT_ERROR },
          ],
        },
        {
          code: `
          function Promise() {
            return { then: 'pending' };
          }
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        {
          code: `
          ns.Promise = function () {
            return { then: 'pending' };
          };
          `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        {
          code: `
          ns.Promise = function () {
            const result = { then: 'pending' };
            return result;
          };
          `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        {
          code: `const options = { then: 2, ...source };`,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        {
          code: `const options = { then: 2, [key]: callback };`,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        {
          code: `const options = { then: 2, ['other']: callback };`,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        {
          code: `const options = { then: 2, then: Function };`,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR, column: 19, endColumn: 23 }],
        },
        {
          code: `const options = { then: 2, 'then': Function };`,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR, column: 19, endColumn: 23 }],
        },
        {
          code: `const options = { then: 2, then: 3 };`,
          filename: testFilePath,
          errors: [
            { messageId: NO_THENABLE_OBJECT_ERROR, column: 19, endColumn: 23 },
            { messageId: NO_THENABLE_OBJECT_ERROR, column: 28, endColumn: 32 },
          ],
        },
        {
          code: `const options = { then: unknownValue };`,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        {
          code: `const options = { then: () => {} };`,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        {
          code: `const options = { get then() { return 2; } };`,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        {
          code: `const options = { then: -2 };`,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        {
          code: `const value = 2; const options = { then: value };`,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        {
          code: `Object.defineProperty(options, 'then', { value: 2 });`,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        {
          code: `export const then = 2;`,
          filename: testFilePath,
          errors: [{ messageId: 'no-thenable-export' }],
        },
        {
          code: `const schema = { then: function() { return this; } };`,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: Tween completion callback - not proper thenable protocol semantics
        // This is like paper.js Tween.then which stores a callback but doesn't return a Promise
        {
          code: `
          const tween = {
            _then: null,
            then: function(callback) {
              this._then = callback;
              return this;
            }
          };
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: Combinator pattern - 'then' used for sequencing, not Promise protocol
        {
          code: `
          const Matcher = {
            then: function(m) {
              return Matcher.seq(this, m);
            }
          };
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: Property with computed key - 'then' is still flagged
        {
          code: `
          const obj = {
            [1 + 1]: 'computed',
            then: function() { return this; },
          };
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: Arrow function assignment NOT delegating to .then()
        {
          code: `
          const result = {};
          result.then = (args) => someOtherCall(args);
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: computed member target is not treated as a Promise/Deferred name
        {
          code: `
          ns[Deferred] = function () {
            this.then = function (cb) { this.cb = cb; };
          };
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: an arrow's lexical this is not a Promise/Deferred instance
        {
          code: `
          exports.Promise = () => {
            this.then = function (callback) { this.callback = callback; };
          };
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: defineProperty on an arrow's lexical this is not a Promise/Deferred instance
        {
          code: `
          exports.Promise = () => {
            Object.defineProperty(this, 'then', { value: function () {} });
          };
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: Reflect.defineProperty has the same lexical-this boundary
        {
          code: `
          exports.Deferred = () => {
            Reflect.defineProperty(this, 'then', { value: function () {} });
          };
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: non-Promise/Deferred member target is not an intentional thenable
        {
          code: `
          ns.Helper = class {
            then(callback) { this.callback = callback; }
          };
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_CLASS_ERROR }],
        },
        // True Positive: non-Promise/Deferred function target is not an intentional thenable
        {
          code: `
          ns.Helper = function () {
            this.then = function (cb) { this.cb = cb; };
          };
          `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: a non-callable descriptor value is not an intentional then method
        {
          code: `
          ns.Deferred = function () {
            Object.defineProperty(this, 'then', { value: 42 });
          };
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: an identifier descriptor key does not prove a callable value property
        {
          code: `
          const key = 'value';
          ns.Deferred = function () {
            Object.defineProperty(this, 'then', { [key]: function () {} });
          };
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: a computed identifier named "value" is not a statically known key
        {
          code: `
          const value = 'get';
          ns.Deferred = function () {
            Object.defineProperty(this, 'then', { [value]: function () {} });
          };
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: a Promise-named outer function does not make a nested function thenable
        {
          code: `
          ns.Promise = function () {
            return function Helper() {
              this.then = function (cb) { this.cb = cb; };
            };
          };
          `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: a nested arrow can return an unrelated thenable object
        {
          code: `
          ns.Promise = function () {
            return () => ({ then: function () {} });
          };
          `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: a nested object is not the named Promise implementation
        {
          code: `
          ns.Promise = function () {
            const helper = { then: function () {} };
          };
          `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: a const thenable that is not returned remains unrelated to the factory
        {
          code: `
          function Deferred() {
            const helper = { then: function () {} };
            return {};
          }
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: a directly named Deferred does not make a non-callable then intentional
        {
          code: `
          function Deferred() {
            this.then = 0;
          }
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: a directly named function expression does not make a non-callable then intentional
        {
          code: `
          const Deferred = function () {
            this.then = 0;
          };
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: a directly named assignment does not make a non-callable then intentional
        {
          code: `
          let Promise;
          Promise = function () {
            this.then = 0;
          };
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: a directly named Promise class does not make a non-callable field intentional
        {
          code: `
          class Promise {
            then = 0;
          }
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_CLASS_ERROR }],
        },
        // True Positive: a reassigned const result is not a proven factory result
        {
          code: `
          function Deferred() {
            const result = { then: function () {} };
            result = {};
            return result;
          }
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: an outer binding returned by Deferred is not its factory result
        {
          code: `
          const result = { then: function () {} };
          function Deferred() {
            return result;
          }
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: returning the binding from a nested function does not return it from Deferred
        {
          code: `
          function Deferred() {
            const result = { then: function () {} };
            function getResult() {
              return result;
            }
            return {};
          }
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: a descriptor object is not a callable then method outside defineProperties
        {
          code: `
          ns.Promise = function () {
            return { then: { value: function () {} } };
          };
          `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: Object.assign does not interpret descriptors as properties
        {
          code: `
          ns.Deferred = function () {
            Object.assign(this, { then: { value: function () {} } });
          };
          `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: a helper then assignment is not owned by the Promise instance
        {
          code: `
          ns.Promise = function () {
            const helper = {};
            helper.then = function () {};
          };
          `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: defineProperty on another receiver is not owned by the Promise instance
        {
          code: `
          ns.Promise = function () {
            const helper = {};
            Object.defineProperty(helper, 'then', { value: function () {} });
          };
          `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: a shadowed Object is not the built-in descriptor utility
        {
          code: `
          ns.Deferred = function () {
            const Object = { defineProperty: () => {} };
            Object.defineProperty(this, 'then', { value: function () {} });
          };
          `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: a shadowed Reflect is not the built-in descriptor utility
        {
          code: `
          ns.Deferred = function () {
            const Reflect = { defineProperty: () => {} };
            Reflect.defineProperty(this, 'then', { value: function () {} });
          };
          `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: accessors are not callable then methods
        {
          code: `
          ns.Promise = class {
            get then() { return 42; }
          };
          `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_CLASS_ERROR }],
        },
        {
          code: `
          ns.Deferred = class {
            set then(value) {}
          };
          `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_CLASS_ERROR }],
        },
        // True Positive: an instance method's returned helper is not a factory result
        {
          code: `
          ns.Promise = class {
            make() {
              return { then: function () {} };
            }
          };
          `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: a static then belongs to the class object, not a Promise instance
        {
          code: `
          ns.Promise = class {
            static then() {}
          };
          `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_CLASS_ERROR }],
        },
        // True Positive: a static block modifies the class object, not a Promise instance
        {
          code: `
          ns.Promise = class {
            static {
              this.then = function () {};
            }
          };
          `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: Object.assign on an arrow's lexical this is not a Promise instance
        {
          code: `
          exports.Promise = () => {
            Object.assign(this, { then: function () {} });
          };
          `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: Object.defineProperties on an arrow's lexical this is not a Promise instance
        {
          code: `
          exports.Promise = () => {
            Object.defineProperties(this, { then: { value: function () {} } });
          };
          `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: Assigning a non-.then method to .then (like jQuery.ready.then = jQuery.fn.ready)
        // RHS accesses a property that is not named 'then', so it's not a Promise delegation
        {
          code: `
          jQuery.ready.then = jQuery.fn.ready;
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // {is, then} pattern should be flagged without validation library dependency
        {
          code: `
          const internals = {
            when(field, options) { return options; },
          };
          const schema = internals.when('leftOperand', {
            is: 'someValue',
            then: { type: 'string' },
            otherwise: { type: 'number' },
          });
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        {
          code: `
          const switchCases = [
            {
              is: 'info',
              then: { type: 'allow' },
            },
            {
              is: 'create',
              then: { type: 'object', required: true },
            },
          ];
        `,
          filename: testFilePath,
          errors: 2,
        },
        {
          code: `
          function createValidator() {
            return {
              when(field, options) { return this; },
              required() { return this; },
            };
          }
          const nameSchema = createValidator().when('hasName', {
            is: true,
            then: (schema) => schema,
          });
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        },
        // True Positive: ordinary class 'then' with no thenable contract declared
        {
          code: `
          class Sequencer {
            then(callback) {
              this.callback = callback;
              return this;
            }
          }
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_CLASS_ERROR }],
        },
        // True Positive: @implements names an unrelated interface, not a thenable contract
        {
          code: `
          /** @implements {Matcher} */
          class MatcherSequencer {
            then(matcher) {
              return MatcherSequencer.seq(this, matcher);
            }
          }
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_CLASS_ERROR }],
        },
        // True Positive: computed 'then' key with no thenable contract declared. The
        // contract exception must widen the accepted key *shapes*, not the name it
        // requires — an unannotated class is still reported regardless of key shape.
        {
          code: `
          class Sequencer {
            ['then'](callback) {
              this.callback = callback;
              return this;
            }
          }
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_CLASS_ERROR }],
        },
        // True Positive: the thenable contract is declared on the outer class, but the
        // reported 'then' method belongs to an unannotated nested class. The contract
        // must not leak from the outer class to the inner one.
        {
          code: `
          /** @implements {IThenable<?>} */
          class Outer {
            method() {
              class Inner {
                then(callback) {
                  this.callback = callback;
                  return this;
                }
              }
              return Inner;
            }
          }
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_CLASS_ERROR }],
        },
        // True Positive: the JSDoc mentions 'PromiseLike' outside of the @implements tag's
        // braces. The thenable-contract match must be scoped to the named type, not to
        // any word appearing elsewhere on the same comment line.
        {
          code: `
          /**
           * @implements {Sequencer} -- not a real PromiseLike, just a chaining helper
           */
          class Sequencer {
            then(callback) {
              this.callback = callback;
              return this;
            }
          }
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_CLASS_ERROR }],
        },
        // True Positive: the named JSDoc type is unrelated; it is merely parameterized by
        // a thenable type. The contract match must not look inside type arguments.
        {
          code: `
          /** @implements {Cache<PromiseLike<string>>} */
          class Store {
            then(callback) {
              this.callback = callback;
              return this;
            }
          }
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_CLASS_ERROR }],
        },
        // True Positive: the thenable contract is declared on the class, but the reported
        // 'then' is a static member. An instance-side contract does not cover the class
        // object itself, so the static 'then' must still be reported.
        {
          code: `
          /** @implements {IThenable<?>} */
          class WithStaticThen {
            static then(onResolve) {
              return onResolve('ready');
            }
          }
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_CLASS_ERROR }],
        },
        // True Positive: same as above, but the static 'then' is a class field
        // (PropertyDefinition) rather than a method.
        {
          code: `
          /** @implements {IThenable<?>} */
          class WithStaticFieldThen {
            static then = (onResolve) => onResolve('ready');
          }
        `,
          filename: testFilePath,
          errors: [{ messageId: NO_THENABLE_CLASS_ERROR }],
        },
      ],
    });
  });

  it('S7739 in TypeScript', () => {
    tsRuleTester.run('S7739 in TypeScript', rule, {
      valid: [
        {
          code: `const schema = { if: {}, then: {}, ...extra, then: {} as const };`,
          filename: tsTestFilePath,
        },
        {
          code: `import { dialects } from '@cucumber/gherkin'; const indentation = { Feature: 0, given: 2, when: 2, then: 2 };`,
          filename: tsTestFilePath,
        },
        ...[
          `export const INDENTATION_DEFAULTS: Readonly<Record<string, number>> = { Feature: 0, given: 2, when: 2, then: 2 };`,
          `const indentation: Readonly<Record<string, number>> = { ...defaults, Feature: 0, given: 2, when: 2, then: 2 };`,
          `const indentation: Record<string, number> = { Feature: 0, given: 2, when: 2, then: 2 };`,
          `const indentation = ({ Feature: 0, given: 2, when: 2, then: 2 }) as const;`,
          `const indentation = ({ Feature: 0, given: 2, when: 2, then: 2 })!;`,
          `const indentation = ({ Feature: 0, given: 2, when: 2, then: 2 }) satisfies Record<string, number>;`,
          `const indentation = <Record<string, number>>{ Feature: 0, given: 2, when: 2, then: 2 };`,
          `const indentation = (({ Feature: 0, given: 2, when: 2, then: 2 }) as const) satisfies Record<string, number>;`,
          `const indentation = { Feature: 0, given: 2, when: 2, then: 2 as const };`,
          `const indentation = { Feature: 0, given: 2, when: 2, then: 2 satisfies number };`,
          `const indentation = { Feature: 0 as const, given: 2, when: 2, then: 2 };`,
          `const indentation = { ['Feature']: 0, given: 2, when: 2, then: 2 };`,
          `const indentation = { Feature: 0, given: 2, when: 2, ['then']: 2 };`,
        ].map(code => ({
          code: `import { dialects } from '@cucumber/gherkin'; ${code}`,
          filename: tsTestFilePath,
        })),
        {
          code: `import '@cucumber/gherkin'; const indentation = { Feature: 0, given: 2, when: 2, then: 2 };`,
          filename: tsTestFilePath,
        },
        {
          code: `
          class CustomPromiseLike implements PromiseLike<string> {
            then<TResult1 = string, TResult2 = never>(
              onfulfilled?: ((value: string) => TResult1 | PromiseLike<TResult1>) | null,
              onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
            ): PromiseLike<TResult1 | TResult2> {
              return Promise.resolve(this.value).then(onfulfilled, onrejected);
            }
          }
        `,
          filename: tsTestFilePath,
        },
        // Explicit thenable contract on a class field (PropertyDefinition), not a method.
        {
          code: `
          class FieldPromiseLike implements PromiseLike<string> {
            then = (onfulfilled?: (value: string) => unknown) => Promise.resolve(this.value).then(onfulfilled);
          }
        `,
          filename: tsTestFilePath,
        },
        // Explicit thenable contract with the bare interface name, no generic type argument.
        {
          code: `
          class BarePromiseLike implements PromiseLike {
            then(onfulfilled?: (value: unknown) => unknown) {
              return Promise.resolve(this.value).then(onfulfilled);
            }
          }
        `,
          filename: tsTestFilePath,
        },
        // Explicit thenable contract as one entry among several in the heritage clause:
        // the check must scan every implemented interface, not just the first one.
        {
          code: `
          interface Marker {}
          class MultiHeritageThenable implements Marker, PromiseLike<string> {
            then(onfulfilled?: (value: string) => unknown) {
              return Promise.resolve(this.value).then(onfulfilled);
            }
          }
        `,
          filename: tsTestFilePath,
        },
      ],
      invalid: [
        ...[
          `const schema = { if: {}, then: {} as const, ...extra };`,
          `import { dialects } from '@cucumber/gherkin'; const indentation = Object.freeze({ Feature: 0, given: 2, when: 2, then: 2 });`,
          `import { dialects } from '@cucumber/gherkin'; const indentation = makeMap({ Feature: 0, given: 2, when: 2, then: 2 });`,
          `export const INDENTATION_DEFAULTS = { Feature: 0, given: 2, when: 2, then: 2 };`,
          `const indentation = { Feature: 0, given: 2, when: 2, then: 2 };`,
          `import { dialects } from '@cucumber/gherkin'; const indentation = { Feature: 0, given: 2, then: 2 };`,
          `import { dialects } from '@cucumber/gherkin'; const indentation = { Feature: 0, given: 2, when: 2, then: 2, ...defaults };`,
          `import { dialects } from '@cucumber/gherkin'; const indentation = { Feature: 0, given: 2, when: 2, then: 2, [key]: callback };`,
          `import type { GherkinDocument } from '@cucumber/gherkin'; const indentation = { Feature: 0, given: 2, when: 2, then: 2 };`,
          `import { type GherkinDocument } from '@cucumber/gherkin'; const indentation = { Feature: 0, given: 2, when: 2, then: 2 };`,
          `import { dialects } from '@cucumber/gherkin'; let indentation = { Feature: 0, given: 2, when: 2, then: 2 };`,
          `import { dialects } from '@cucumber/gherkin'; const indentation = { Feature: 0, given: 2, when: 2, then: 2, given: callback };`,
          `import { dialects } from '@cucumber/gherkin'; const indentation = { Feature: 0, given: 2, when: 2, then: 2, other: callback };`,
        ].map(code => ({
          code,
          filename: tsTestFilePath,
          errors: [{ messageId: NO_THENABLE_OBJECT_ERROR }],
        })),
        {
          code: `import { dialects } from '@cucumber/gherkin'; const indentation = { Feature: 0, given: 2, when: 2, then: 2, then: callback };`,
          filename: tsTestFilePath,
          errors: [
            { messageId: NO_THENABLE_OBJECT_ERROR },
            { messageId: NO_THENABLE_OBJECT_ERROR },
          ],
        },
        {
          code: `import { dialects } from '@cucumber/gherkin'; const indentation = { Feature: 0, given: 2, when: 2, then: 2, ['then']: callback };`,
          filename: tsTestFilePath,
          errors: [
            { messageId: NO_THENABLE_OBJECT_ERROR },
            { messageId: NO_THENABLE_OBJECT_ERROR },
          ],
        },
        {
          code: `
          class Sequencer {
            then(callback: () => void) {
              this.callback = callback;
              return this;
            }
          }
        `,
          filename: tsTestFilePath,
          errors: [{ messageId: NO_THENABLE_CLASS_ERROR }],
        },
        // True Positive: the implemented interface is unrelated; it is merely parameterized
        // by a thenable type. The contract match must not look inside type arguments.
        {
          code: `
          interface Cache<T> {}
          class Store implements Cache<PromiseLike<string>> {
            then(callback: () => void) {
              this.callback = callback;
              return this;
            }
          }
        `,
          filename: tsTestFilePath,
          errors: [{ messageId: NO_THENABLE_CLASS_ERROR }],
        },
        // True Positive: the thenable contract is declared on the class, but the reported
        // 'then' is a static member. An instance-side contract does not cover the class
        // object itself, so the static 'then' must still be reported.
        {
          code: `
          class WithStaticThen implements PromiseLike<string> {
            static then(callback: () => void) {
              return callback();
            }
          }
        `,
          filename: tsTestFilePath,
          errors: [{ messageId: NO_THENABLE_CLASS_ERROR }],
        },
        // True Positive: same as above, but the static 'then' is a class field
        // (PropertyDefinition) rather than a method.
        {
          code: `
          class WithStaticFieldThen implements PromiseLike<string> {
            static then = (callback: () => void) => callback();
          }
        `,
          filename: tsTestFilePath,
          errors: [{ messageId: NO_THENABLE_CLASS_ERROR }],
        },
      ],
    });
  });
});
