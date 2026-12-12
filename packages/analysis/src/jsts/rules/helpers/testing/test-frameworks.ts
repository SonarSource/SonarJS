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
import type { Rule } from 'eslint';
import type estree from 'estree';
import { getDependenciesSanitizePaths } from '../dependency-manifests/dependencies.js';
import { getPackageJsonManifestsSanitizePaths } from '../dependency-manifests/all-in-parent-dirs.js';
import * as Ava from './ava.js';
import {
  isJasmineSkippedTest,
  isJestSkippedTest,
  isMochaSkippedTest,
} from './mocha-style-test-frameworks.js';
import type { TestCase } from './mocha.js';
import * as NodeTest from './node-test.js';
import * as Playwright from './playwright.js';
import * as Vitest from './vitest.js';

type TestDeclarationDetector = {
  framework: string;
  isEnabled(context: Rule.RuleContext): boolean;
  getDeclaration(
    context: Rule.RuleContext,
    call: estree.CallExpression,
  ): { runs: boolean; modifier?: string } | undefined;
  extractTestCase(context: Rule.RuleContext, call: estree.CallExpression): TestCase | null;
};

const testDeclarationDetectors = [
  {
    framework: 'ava',
    isEnabled: Ava.isAvaEnabled,
    getDeclaration: Ava.getTestDeclaration,
    extractTestCase: Ava.extractTestCase,
  },
] as const satisfies readonly TestDeclarationDetector[];

export type FrameworkTestCase = TestCase & {
  framework: (typeof testDeclarationDetectors)[number]['framework'];
};

type TestDeclaration = {
  runs: boolean;
  modifier?: string;
  getTestCase(): FrameworkTestCase | null;
};

/** Finds declarations for registered frameworks (currently AVA). Resolves callbacks on request. */
export function getTestDeclarationLookup(
  context: Rule.RuleContext,
): ((call: estree.CallExpression) => TestDeclaration | undefined) | undefined {
  const detectors = testDeclarationDetectors.filter(detector => detector.isEnabled(context));
  if (detectors.length === 0) {
    return undefined;
  }
  return call => {
    for (const detector of detectors) {
      const declaration = detector.getDeclaration(context, call);
      if (declaration) {
        return {
          ...declaration,
          getTestCase() {
            const test = detector.extractTestCase(context, call);
            return test ? { ...test, framework: detector.framework } : null;
          },
        };
      }
    }
    return undefined;
  };
}

export type SkippedTest = {
  node: estree.Node;
  hasReason: boolean;
  /** The call may be explained by an adjacent comment. */
  commentTarget?: estree.CallExpression;
};

// Preserve the order used to select a syntax-based fallback when projects use several frameworks.
const skippedTestDetectors = [
  { dependencies: ['jasmine'], isSkippedTest: isJasmineSkippedTest },
  { dependencies: ['jest'], isSkippedTest: isJestSkippedTest },
  { dependencies: ['vitest'], isSkippedTest: Vitest.isSkippedTest },
  { dependencies: ['mocha'], isSkippedTest: isMochaSkippedTest },
  {
    dependencies: ['cypress'],
    isSkippedTest: (call: estree.CallExpression) => isMochaSkippedTest(call, false),
  },
  { dependencies: ['@playwright/test'], isSkippedTest: Playwright.isSkippedTest },
];

export function getSkippedTestLookup(
  context: Rule.RuleContext,
): ((call: estree.CallExpression) => SkippedTest[] | undefined) | undefined {
  const findDeclaration = getTestDeclarationLookup(context);
  const dependencies = getDependenciesSanitizePaths(context);
  const fallback = skippedTestDetectors.find(detector =>
    detector.dependencies.some(dependency => dependencies.has(dependency)),
  );
  const useNodeTest = !fallback && getPackageJsonManifestsSanitizePaths(context).length > 0;
  if (!findDeclaration && !fallback && !useNodeTest) {
    return undefined;
  }

  return call => {
    const declaration = findDeclaration?.(call);
    if (declaration || fallback) {
      const skipped = declaration ? declaration.modifier === 'skip' : fallback?.isSkippedTest(call);
      return skipped ? [{ node: call.callee, hasReason: false, commentTarget: call }] : undefined;
    }
    return useNodeTest ? NodeTest.getSkippedTests(context, call) : undefined;
  };
}

/**
 * Test framework structural functions whose callbacks define test structure
 * rather than business logic. Covers: Mocha, Jest, Vitest, Jasmine, Node.js test runner.
 */
export const TEST_FRAMEWORK_STRUCTURE_FUNCTIONS = new Set([
  // Test suites
  'describe',
  'context', // Mocha alias for describe
  'suite', // Mocha TDD interface
  // Test cases
  'it',
  'test',
  'specify', // Mocha alias for it
  // Lifecycle hooks
  'before',
  'after',
  'beforeEach',
  'afterEach',
  'beforeAll', // Jest, Vitest
  'afterAll', // Jest, Vitest
  // Skipped tests (Mocha, Jest, Jasmine)
  'xdescribe',
  'xcontext',
  'xit',
  'xtest',
  // Focused tests (Mocha, Jest, Jasmine)
  'fdescribe',
  'fcontext',
  'fit',
  'ftest',
]);

/**
 * Checks if a CallExpression is a test framework structural function.
 * Handles both direct calls (describe()) and member expressions (describe.only()).
 */
export function isTestFrameworkCall(node: estree.Node): boolean {
  if (node.type !== 'CallExpression') {
    return false;
  }
  const { callee } = node;

  // Direct call: describe("test", () => {})
  if (callee.type === 'Identifier') {
    return TEST_FRAMEWORK_STRUCTURE_FUNCTIONS.has(callee.name);
  }

  // Member expression: describe.only("test", () => {}), test.skip("test", () => {}), etc.
  if (callee.type === 'MemberExpression' && callee.object.type === 'Identifier') {
    return TEST_FRAMEWORK_STRUCTURE_FUNCTIONS.has(callee.object.name);
  }

  return false;
}
