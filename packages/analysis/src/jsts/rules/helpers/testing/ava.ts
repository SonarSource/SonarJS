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
import type { Rule, Scope } from 'eslint';
import type estree from 'estree';
import { getParent } from '../ancestor.js';
import {
  getVariableFromName,
  isFunctionNode,
  isIdentifier,
  isStringLiteral,
  resolveLocalHelper,
} from '../ast.js';
import { getDependenciesSanitizePaths } from '../dependency-manifests/dependencies.js';
import { getFullyQualifiedName, importsModule } from '../module.js';
import type { TestCase } from './mocha.js';

const AVA_MODULE = 'ava';
const TEST_NAME = /^ava(?:\.serial)?(?:\.failing)?(?:\.(only|skip))?$/;
const TODO_NAME = /^ava(?:\.serial)?\.todo$/;
const ASSERTION_METHODS = new Set([
  'assert',
  'deepEqual',
  'fail',
  'false',
  'falsy',
  'is',
  'like',
  'not',
  'notDeepEqual',
  'notRegex',
  'notThrows',
  'notThrowsAsync',
  'pass',
  'plan',
  'regex',
  'snapshot',
  'throws',
  'throwsAsync',
  'true',
  'truthy',
  'try',
]);

export function isAvaEnabled(context: Rule.RuleContext): boolean {
  return (
    getDependenciesSanitizePaths(context).has(AVA_MODULE) && importsModule(context, [AVA_MODULE])
  );
}

export function getTestDeclaration(
  context: Rule.RuleContext,
  call: estree.CallExpression,
): { runs: boolean; modifier?: string } | undefined {
  if (call.arguments.length === 0) {
    return undefined;
  }
  const name = getFullyQualifiedName(context, call.callee);
  if (name === null) {
    return undefined;
  }
  if (TODO_NAME.test(name)) {
    return { runs: false };
  }
  const match = TEST_NAME.exec(name);
  if (match) {
    const modifier = match[1];
    return { runs: modifier !== 'skip', modifier };
  }
  return undefined;
}

export function extractTestCase(
  context: Rule.RuleContext,
  call: estree.CallExpression,
): TestCase | null {
  // A test takes either a callback first or a title followed by a callback.
  const [first, second] = call.arguments;
  const callback = resolveCallback(context, first) ?? resolveCallback(context, second);
  return callback ? { node: call.callee, callback } : null;
}

function resolveCallback(
  context: Rule.RuleContext,
  node: estree.Node | undefined,
): estree.Function | undefined {
  if (node && isFunctionNode(node)) {
    return node;
  }
  if (isIdentifier(node)) {
    return resolveLocalHelper(context, node);
  }
  return undefined;
}

function staticMemberName(member: estree.MemberExpression): string | undefined {
  if (member.computed && isStringLiteral(member.property)) {
    return member.property.value;
  }
  if (!member.computed && isIdentifier(member.property)) {
    return member.property.name;
  }
  return undefined;
}

export function getContextVariable(context: Rule.RuleContext, callback: estree.Function) {
  const [parameter] = callback.params;
  return isIdentifier(parameter)
    ? getVariableFromName(context, parameter.name, parameter)
    : undefined;
}

export function getAsyncAssertionNode(
  context: Rule.RuleContext,
  call: estree.CallExpression,
  testContext: Scope.Variable,
): estree.MemberExpression | null {
  const { callee } = call;
  if (callee.type !== 'MemberExpression' || !isIdentifier(callee.object)) {
    return null;
  }
  const method = staticMemberName(callee);
  if (method !== 'throwsAsync' && method !== 'notThrowsAsync') {
    return null;
  }
  return getVariableFromName(context, callee.object.name, callee.object) === testContext
    ? callee
    : null;
}

export function hasContextAssertion(context: Rule.RuleContext, callback: estree.Function): boolean {
  const variable = getContextVariable(context, callback);
  return (
    variable?.references.some(({ identifier }) => {
      const parent = getParent(context, identifier);
      if (parent?.type === 'CallExpression' && parent.arguments.includes(identifier)) {
        // Like AVA's ESLint rule, allow helpers that can assert through the context they receive.
        return true;
      }
      if (parent?.type !== 'MemberExpression' || parent.object !== identifier) {
        return false;
      }
      const method = staticMemberName(parent);
      if (method === undefined || !ASSERTION_METHODS.has(method)) {
        return false;
      }
      const use = getParent(context, parent);
      if (
        use?.type === 'MemberExpression' &&
        use.object === parent &&
        !use.computed &&
        isIdentifier(use.property, 'skip')
      ) {
        const call = getParent(context, use);
        return call?.type === 'CallExpression' && call.callee === use;
      }
      return use?.type === 'CallExpression' && use.callee === parent;
    }) ?? false
  );
}
