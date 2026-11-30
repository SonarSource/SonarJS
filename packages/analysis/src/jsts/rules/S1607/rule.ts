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
// https://sonarsource.github.io/rspec/#/rspec/S1607

import type { Rule } from 'eslint';
import type estree from 'estree';
import { generateMeta } from '../helpers/generate-meta.js';
import { getFullyQualifiedName } from '../helpers/module.js';
import {
  getProperty,
  getValueOfExpression,
  hasStringFirstArgument,
  isFunctionInvocation,
  isIdentifier,
  isLiteral,
  isMethodInvocation,
  resolveFunction,
} from '../helpers/ast.js';
import * as meta from './generated-meta.js';
import type { TSESTree } from '@typescript-eslint/utils';
import { getDependenciesSanitizePaths } from '../helpers/dependency-manifests/dependencies.js';
import { getPackageJsonManifestsSanitizePaths } from '../helpers/dependency-manifests/all-in-parent-dirs.js';
import { getTestDeclarationLookup } from '../helpers/testing/test-frameworks.js';
import * as Playwright from '../helpers/testing/playwright.js';

const mochaSkipFunctionNames = ['it', 'describe', 'context', 'specify'];
const mochaXFunctionNames = ['xit', 'xdescribe', 'xcontext', 'xspecify'];
const vitestSkipFunctionNames = ['it', 'test', 'describe', 'suite'];

export const rule: Rule.RuleModule = {
  meta: generateMeta(meta, {
    messages: {
      removeOrExplainTest: 'Remove this unit test or explain why it is ignored.',
    },
  }),
  create(context) {
    const otherFrameworkListener = getOtherFrameworkListener();
    const findTestDeclaration = getTestDeclarationLookup(context);
    if (!findTestDeclaration) {
      return otherFrameworkListener;
    }

    return {
      CallExpression(node) {
        const declaration = findTestDeclaration(node);
        if (!declaration) {
          otherFrameworkListener.CallExpression?.(node);
        } else if (declaration.modifier === 'skip' && !hasExplanationComment(node)) {
          context.report({ node: node.callee, messageId: 'removeOrExplainTest' });
        }
      },
    };

    function getOtherFrameworkListener(): Rule.RuleListener {
      const dependencies = getDependenciesSanitizePaths(context);
      switch (true) {
        case dependencies.has('jasmine'):
          return jasmineListener();
        case dependencies.has('jest'):
          return jestListener();
        case dependencies.has('vitest'):
          return vitestListener();
        case dependencies.has('mocha'):
        case dependencies.has('cypress'):
          return mochaListener();
        case dependencies.has('@playwright/test'):
          return playwrightListener();
        case getPackageJsonManifestsSanitizePaths(context).length > 0:
          return nodejsListener();
        default:
          return {};
      }
    }

    /**
     * Returns a rule listener specific to Jasmine.
     *
     * Ignoring tests with Jasmine is done by using `xit`, `xdescribe`, or `xcontext`.
     */
    function jasmineListener(): Rule.RuleListener {
      return {
        CallExpression(node: estree.CallExpression) {
          if (isJasmineIgnoredTest(node) && !hasExplanationComment(node)) {
            context.report({
              node: node.callee,
              messageId: 'removeOrExplainTest',
            });
          }
        },
      };
    }

    /**
     * Returns a rule listener specific to Jest.
     *
     * Ignoring tests with Jest is done by using `test.skip`, `it.skip`, or `describe.skip`.
     */
    function jestListener(): Rule.RuleListener {
      return {
        CallExpression(node: estree.CallExpression) {
          if (isJestIgnoredTest(node) && !hasExplanationComment(node)) {
            context.report({
              node: node.callee,
              messageId: 'removeOrExplainTest',
            });
          }
        },
      };
    }

    /**
     * Returns a rule listener specific to Vitest.
     *
     * Ignoring tests with Vitest is done by using `test.skip`, `it.skip`, `describe.skip`, or `suite.skip`.
     */
    function vitestListener(): Rule.RuleListener {
      return {
        CallExpression(node: estree.CallExpression) {
          if (isVitestIgnoredTest(node) && !hasExplanationComment(node)) {
            context.report({
              node: node.callee,
              messageId: 'removeOrExplainTest',
            });
          }
        },
      };
    }

    /**
     * Returns a rule listener specific to Mocha.
     *
     * Ignoring tests with Mocha is done by using `it.skip`, `describe.skip`, `context.skip`, `specify.skip`,
     * or x-prefixed aliases.
     */
    function mochaListener(): Rule.RuleListener {
      return {
        CallExpression(node: estree.CallExpression) {
          if (isMochaIgnoredTest(node) && !hasExplanationComment(node)) {
            context.report({
              node: node.callee,
              messageId: 'removeOrExplainTest',
            });
          }
        },
      };
    }

    /**
     * Returns a rule listener specific to Playwright.
     *
     * Ignoring tests with Playwright is done by definition-style APIs like `test.skip` and `test.describe.skip`.
     */
    function playwrightListener(): Rule.RuleListener {
      return {
        CallExpression(node: estree.CallExpression) {
          if (isPlaywrightIgnoredTest(node) && !hasExplanationComment(node)) {
            context.report({
              node: node.callee,
              messageId: 'removeOrExplainTest',
            });
          }
        },
      };
    }

    /**
     * Returns a rule listener specific to Node.js test runner API.
     *
     * Ignoring tests with Node.js test runner API is done by using either:
     *  - by passing the skip option to the test, i.e. `test('name', { skip: true }, () => {})`, or
     *  - by calling the test context's `skip()` method, i.e. `test.skip('name', t => { t.skip(); })`.
     */
    function nodejsListener(): Rule.RuleListener {
      return {
        CallExpression: (node: estree.CallExpression) => {
          const fqn = getFullyQualifiedName(context, node.callee);
          if (fqn !== 'test') {
            return;
          }

          switch (node.arguments.length) {
            case 2:
              handleSkipMethod(node);
              break;
            case 3:
              handleSkipOption(node);
              break;
            default:
              return;
          }
        },
      };
    }

    /**
     * Handle the pattern `test('name', t => { t.skip(); })`.
     */
    function handleSkipMethod(node: estree.CallExpression) {
      const fn = resolveFunction(context, node.arguments[1]);
      if (!fn) {
        return;
      }

      const testCtxParam = fn.params[0];
      if (!testCtxParam || !isIdentifier(testCtxParam)) {
        return;
      }

      const scopeVariables = context.sourceCode.scopeManager.getDeclaredVariables(fn);
      const testCtxVar = scopeVariables.find(v => v.name === testCtxParam.name);
      if (!testCtxVar) {
        return;
      }

      for (const testCtxRef of testCtxVar.references) {
        const testCtxIden = testCtxRef.identifier as TSESTree.Identifier;

        const maybeSkipCall = testCtxIden?.parent?.parent;
        if (maybeSkipCall?.type !== 'CallExpression') {
          continue;
        }

        const skipCall = maybeSkipCall as estree.CallExpression;
        if (!isMethodInvocation(skipCall, testCtxIden.name, 'skip', 0)) {
          continue;
        }

        const skipArg = skipCall.arguments[0];
        if (!skipArg || (isLiteral(skipArg) && skipArg.value === '')) {
          context.report({
            node: skipCall.callee,
            messageId: 'removeOrExplainTest',
          });
          break;
        }
      }
    }

    /**
     * Handle the pattern `test('name', { skip: true }, () => {})`.
     */
    function handleSkipOption(node: estree.CallExpression) {
      const options = getValueOfExpression(context, node.arguments[1], 'ObjectExpression');
      if (!options) {
        return;
      }

      const skipProperty = getProperty(options, 'skip', context);
      if (!skipProperty) {
        return;
      }

      const skipValue = getValueOfExpression(context, skipProperty.value, 'Literal');
      if (!skipValue || (skipValue.value !== true && skipValue.value !== '')) {
        return;
      }

      context.report({
        node: skipProperty,
        messageId: 'removeOrExplainTest',
      });
    }

    /**
     * Checks if the node denoting a test has an adjacent explanation comment.
     */
    function hasExplanationComment(node: estree.CallExpression) {
      function isAdjacent(comment: estree.Comment, node: estree.Node) {
        const commentLine = comment.loc!.end.line;
        const nodeLine = node.loc!.start.line;
        return Math.abs(commentLine - nodeLine) <= 1;
      }

      function hasContent(comment: estree.Comment) {
        return /\p{L}/u.test(comment.value.trim());
      }

      const comments = context.sourceCode.getAllComments();
      return comments.some(comment => isAdjacent(comment, node) && hasContent(comment));
    }
  },
};

function isJasmineIgnoredTest(node: estree.CallExpression) {
  // Jasmine uses x-prefixed globals to disable tests: xit(...), xdescribe(...), xcontext(...).
  return isIdentifier(node.callee, 'xit', 'xdescribe', 'xcontext');
}

function isJestIgnoredTest(node: estree.CallExpression) {
  // Jest supports .skip calls and x-prefixed aliases: test.skip(...), it.skip(...), xtest(...).
  return (
    isMethodInvocation(node, 'test', 'skip', 0) ||
    isMethodInvocation(node, 'it', 'skip', 0) ||
    isMethodInvocation(node, 'describe', 'skip', 0) ||
    isFunctionInvocation(node, 'xtest', 0) ||
    isFunctionInvocation(node, 'xit', 0) ||
    isFunctionInvocation(node, 'xdescribe', 0)
  );
}

function isMochaIgnoredTest(node: estree.CallExpression) {
  // Mocha and Cypress use .skip on BDD globals and x-prefixed aliases: specify.skip(...), xspecify(...).
  return (
    mochaSkipFunctionNames.some(name => isMethodInvocation(node, name, 'skip', 0)) ||
    mochaXFunctionNames.some(name => isFunctionInvocation(node, name, 0))
  );
}

function isVitestIgnoredTest(node: estree.CallExpression) {
  // Vitest mirrors Jest-style .skip calls and also supports suite.skip(...).
  return vitestSkipFunctionNames.some(name => isMethodInvocation(node, name, 'skip', 0));
}

function isPlaywrightIgnoredTest(node: estree.CallExpression) {
  // Playwright definition-style skips start with a test title: test.skip('title', async () => {}).
  return (
    (isMethodInvocation(node, 'test', 'skip', 0) && hasStringFirstArgument(node)) ||
    isPlaywrightSkippedDescribe(node)
  );
}

function isPlaywrightSkippedDescribe(node: estree.CallExpression): boolean {
  // Playwright skipped suites can be plain or modifier chains: test.describe.parallel.skip('title', ...).
  if (
    node.callee.type !== 'MemberExpression' ||
    node.callee.computed ||
    !isIdentifier(node.callee.property, 'skip')
  ) {
    return false;
  }

  return Playwright.isDescribe(node.callee.object) && hasStringFirstArgument(node);
}
