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
// https://sonarsource.github.io/rspec/#/rspec/S8780/javascript

import type { Rule } from 'eslint';
import type estree from 'estree';
import { generateMeta } from '../helpers/generate-meta.js';
import { isIdentifier } from '../helpers/ast.js';
import {
  collectCallChain,
  getRootCall,
  unwrapChainExpression,
} from '../helpers/expect-call-chain.js';
import { getTestAsyncAssertionNode } from '../helpers/testing/assertion-frameworks.js';
import {
  type FrameworkTestCase,
  getTestDeclarationLookup,
} from '../helpers/testing/test-frameworks.js';
import { extractTestCase } from '../helpers/testing/mocha.js';
import { getFullyQualifiedName, importsOrDependsOnModule } from '../helpers/module.js';
import * as meta from './generated-meta.js';

const messages = {
  awaitOrReturn: 'Await or return this async assertion.',
};

const JEST_MODULES = ['jest', '@jest/globals'];
const VITEST_MODULES = ['vitest'];
const JASMINE_MODULES = ['jasmine'];
const JASMINE_DEPENDENCIES = ['jasmine', 'jasmine-core', 'jasmine-node', 'karma-jasmine'];
const PLAYWRIGHT_MODULES = ['@playwright/test'];
const BUN_MODULES = ['bun:test'];
const NODE_TEST_MODULES = ['node:test'];

const TEST_FUNCTION_NAMES = new Set([
  'it',
  'it.only',
  'it.skip',
  'test',
  'test.only',
  'test.skip',
  'specify',
  'specify.only',
  'specify.skip',
  'vitest.it',
  'vitest.it.only',
  'vitest.it.skip',
  'vitest.test',
  'vitest.test.only',
  'vitest.test.skip',
  '@playwright.test.test',
  '@playwright.test.test.only',
  '@playwright.test.test.skip',
  'bun:test.it',
  'bun:test.it.only',
  'bun:test.it.skip',
  'bun:test.test',
  'bun:test.test.only',
  'bun:test.test.skip',
  'test.it',
  'test.it.only',
  'test.it.skip',
  'test.test',
  'test.test.only',
  'test.test.skip',
]);

const PLAYWRIGHT_ASYNC_MATCHERS = new Set([
  'toBeAttached',
  'toBeChecked',
  'toBeDisabled',
  'toBeEditable',
  'toBeEmpty',
  'toBeEnabled',
  'toBeFocused',
  'toBeHidden',
  'toBeInViewport',
  'toBeOK',
  'toBeVisible',
  'toContainClass',
  'toContainText',
  'toHaveAccessibleDescription',
  'toHaveAccessibleName',
  'toHaveAttribute',
  'toHaveClass',
  'toHaveCount',
  'toHaveCSS',
  'toHaveId',
  'toHaveJSProperty',
  'toHaveRole',
  'toHaveScreenshot',
  'toHaveText',
  'toHaveTitle',
  'toHaveURL',
  'toHaveValue',
  'toHaveValues',
  'toMatchAriaSnapshot',
]);

type Frameworks = {
  jest: boolean;
  vitest: boolean;
  jasmine: boolean;
  playwright: boolean;
  bun: boolean;
  nodeTest: boolean;
};

type FunctionArgument = estree.FunctionExpression | estree.ArrowFunctionExpression;

export const rule: Rule.RuleModule = {
  meta: generateMeta(meta, { messages }),

  create(context: Rule.RuleContext) {
    const findTestDeclaration = getTestDeclarationLookup(context);
    const frameworks = {
      jest: importsOrDependsOnModule(context, JEST_MODULES, ['jest']),
      vitest: importsOrDependsOnModule(context, VITEST_MODULES, VITEST_MODULES),
      jasmine: importsOrDependsOnModule(context, JASMINE_MODULES, JASMINE_DEPENDENCIES),
      playwright: importsOrDependsOnModule(context, PLAYWRIGHT_MODULES, PLAYWRIGHT_MODULES),
      bun: importsOrDependsOnModule(context, BUN_MODULES, BUN_MODULES),
      nodeTest: importsOrDependsOnModule(context, NODE_TEST_MODULES, NODE_TEST_MODULES),
    };

    if (!findTestDeclaration && !Object.values(frameworks).some(Boolean)) {
      return {};
    }

    const reported = new WeakSet<estree.Node>();
    return {
      'CallExpression:exit'(call: estree.CallExpression) {
        const declaration = findTestDeclaration?.(call);
        if (declaration && !declaration.runs) {
          return;
        }
        const frameworkTest = declaration?.getTestCase();
        const callback = declaration
          ? frameworkTest?.callback
          : extractSupportedTestCallback(context, call);
        if (callback?.body.type !== 'BlockStatement') {
          return;
        }
        if (!declaration && usesDoneCallback(context, call, callback, frameworks)) {
          return;
        }

        forEachExpressionStatement(callback.body, statement => {
          const assertionNode = getAsyncAssertionNode(
            context,
            statement.expression,
            frameworks,
            frameworkTest ?? undefined,
          );
          if (assertionNode && !reported.has(assertionNode)) {
            reported.add(assertionNode);
            context.report({
              node: assertionNode,
              messageId: 'awaitOrReturn',
            });
          }
        });
      },
    };
  },
};

function extractSupportedTestCallback(
  context: Rule.RuleContext,
  call: estree.CallExpression,
): estree.Function | null {
  const mochaTestCase = extractTestCase(call);
  if (mochaTestCase) {
    return isFunctionArgument(mochaTestCase.callback) ? mochaTestCase.callback : null;
  }

  const name = getFullyQualifiedName(context, call.callee) ?? getDottedName(call.callee);
  if (!name || !TEST_FUNCTION_NAMES.has(name)) {
    return null;
  }

  for (const argument of call.arguments) {
    if (isFunctionArgument(argument)) {
      return argument;
    }
  }
  return null;
}

function isFunctionArgument(node: estree.Node | estree.SpreadElement): node is FunctionArgument {
  return node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression';
}

/**
 * Jest/Jasmine/Vitest and Bun pass a `done` callback whenever the test function declares a
 * parameter (arity-based, regardless of its name). Mixing that with an awaited/returned assertion
 * makes the runtime throw ("cannot both take a 'done' callback and return something"), so the fix
 * this rule suggests doesn't apply to such tests. Node's first callback parameter is a
 * `TestContext`, while a second parameter is the `done` callback, so node:test calls are excluded
 * from this heuristic only when they have a single callback parameter.
 * Playwright's fixtures parameter is always a destructuring pattern, never a plain identifier, so
 * it isn't mistaken for a done callback.
 */
function usesDoneCallback(
  context: Rule.RuleContext,
  call: estree.CallExpression,
  callback: estree.Function,
  frameworks: Frameworks,
): boolean {
  if (frameworks.nodeTest && isNodeTestCall(context, call)) {
    return callback.params.length >= 2;
  }
  const [firstParam] = callback.params;
  return firstParam?.type === 'Identifier';
}

function isNodeTestCall(context: Rule.RuleContext, call: estree.CallExpression): boolean {
  const fqn = getFullyQualifiedName(context, call.callee);
  return (
    fqn === 'test' ||
    fqn === 'test.only' ||
    fqn === 'test.skip' ||
    fqn === 'test.it' ||
    fqn === 'test.it.only' ||
    fqn === 'test.it.skip' ||
    fqn === 'test.test' ||
    fqn === 'test.test.only' ||
    fqn === 'test.test.skip'
  );
}

function forEachExpressionStatement(
  node: estree.Statement,
  callback: (statement: estree.ExpressionStatement) => void,
): void {
  switch (node.type) {
    case 'ExpressionStatement':
      callback(node);
      return;
    case 'BlockStatement':
      node.body.forEach(child => forEachExpressionStatement(child, callback));
      return;
    case 'IfStatement':
      forEachExpressionStatement(node.consequent, callback);
      if (node.alternate) {
        forEachExpressionStatement(node.alternate, callback);
      }
      return;
    case 'ForStatement':
    case 'ForInStatement':
    case 'ForOfStatement':
    case 'WhileStatement':
    case 'DoWhileStatement':
    case 'LabeledStatement':
    case 'WithStatement':
      forEachExpressionStatement(node.body, callback);
      return;
    case 'SwitchStatement':
      node.cases.forEach(switchCase =>
        switchCase.consequent.forEach(child => forEachExpressionStatement(child, callback)),
      );
      return;
    case 'TryStatement':
      forEachExpressionStatement(node.block, callback);
      if (node.handler) {
        forEachExpressionStatement(node.handler.body, callback);
      }
      if (node.finalizer) {
        forEachExpressionStatement(node.finalizer, callback);
      }
      return;
  }
}

function getAsyncAssertionNode(
  context: Rule.RuleContext,
  expression: estree.Expression,
  frameworks: Frameworks,
  frameworkTest: FrameworkTestCase | undefined,
): estree.Node | null {
  const unwrapped = unwrapChainExpression(expression);
  if (unwrapped.type === 'AwaitExpression') {
    return null;
  }
  if (unwrapped.type !== 'CallExpression') {
    return null;
  }

  const testAssertion = frameworkTest
    ? getTestAsyncAssertionNode(context, unwrapped, frameworkTest)
    : null;
  return (
    testAssertion ??
    getJestOrVitestAsyncNode(context, unwrapped, frameworks) ??
    getJasmineAsyncNode(context, unwrapped, frameworks) ??
    getNodeAssertAsyncNode(context, unwrapped, frameworks) ??
    getPlaywrightAsyncNode(context, unwrapped, frameworks)
  );
}

function getJestOrVitestAsyncNode(
  context: Rule.RuleContext,
  call: estree.CallExpression,
  frameworks: Frameworks,
): estree.Node | null {
  if (!frameworks.jest && !frameworks.vitest && !frameworks.bun) {
    return null;
  }

  const { segments } = collectCallChain(call);
  const asyncSegment = segments.find(
    segment => segment.name === 'resolves' || segment.name === 'rejects',
  );
  if (!asyncSegment) {
    return null;
  }

  const root = getRootCall(call);
  if (!root || !isExpectCall(context, root, frameworks, false)) {
    return null;
  }

  return asyncSegment.node;
}

function getNodeAssertAsyncNode(
  context: Rule.RuleContext,
  call: estree.CallExpression,
  frameworks: Frameworks,
): estree.Node | null {
  if (!frameworks.nodeTest) {
    return null;
  }

  const fqn = getFullyQualifiedName(context, call.callee);
  return fqn === 'assert.rejects' ||
    fqn === 'assert.doesNotReject' ||
    fqn === 'assert.strict.rejects' ||
    fqn === 'assert.strict.doesNotReject'
    ? call.callee
    : null;
}

function getJasmineAsyncNode(
  context: Rule.RuleContext,
  call: estree.CallExpression,
  frameworks: Frameworks,
): estree.Node | null {
  if (!frameworks.jasmine) {
    return null;
  }

  const root = getRootCall(call);
  if (root && isNamedCall(context, root, 'expectAsync', ['jasmine.expectAsync'])) {
    return root.callee;
  }

  return null;
}

function getPlaywrightAsyncNode(
  context: Rule.RuleContext,
  call: estree.CallExpression,
  frameworks: Frameworks,
): estree.Node | null {
  if (!frameworks.playwright || call.callee.type !== 'MemberExpression' || call.callee.computed) {
    return null;
  }

  const matcher = call.callee.property;
  if (!isIdentifier(matcher) || !PLAYWRIGHT_ASYNC_MATCHERS.has(matcher.name)) {
    return null;
  }

  const root = getRootCall(call);
  if (root && isExpectCall(context, root, frameworks, true)) {
    return matcher;
  }

  return null;
}

function isExpectCall(
  context: Rule.RuleContext,
  call: estree.CallExpression,
  frameworks: Frameworks,
  playwrightOnly: boolean,
): boolean {
  const fqn = getFullyQualifiedName(context, call.callee);
  if (fqn) {
    return playwrightOnly
      ? fqn === '@playwright.test.expect'
      : fqn === 'expect' ||
          fqn === '@jest.globals.expect' ||
          fqn === 'vitest.expect' ||
          fqn === 'bun:test.expect' ||
          (frameworks.jest && isIdentifier(call.callee, 'expect')) ||
          (frameworks.vitest && isIdentifier(call.callee, 'expect')) ||
          (frameworks.bun && isIdentifier(call.callee, 'expect'));
  }

  return !playwrightOnly && isIdentifier(call.callee, 'expect');
}

function isNamedCall(
  context: Rule.RuleContext,
  call: estree.CallExpression,
  globalName: string,
  importedNames: string[],
): boolean {
  const fqn = getFullyQualifiedName(context, call.callee);
  return importedNames.includes(fqn ?? '') || isIdentifier(call.callee, globalName);
}

function getDottedName(node: estree.Node): string | null {
  if (node.type === 'Identifier') {
    return node.name;
  }
  if (node.type !== 'MemberExpression' || node.computed || !isIdentifier(node.property)) {
    return null;
  }
  const objectName = getDottedName(node.object);
  return objectName ? `${objectName}.${node.property.name}` : null;
}
