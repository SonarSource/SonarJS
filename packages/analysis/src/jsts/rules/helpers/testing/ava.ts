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
import type { ParserServicesWithTypeInformation } from '@typescript-eslint/utils';
import ts from 'typescript';
import {
  getUniqueWriteReference,
  getVariableFromName,
  isFunctionNode,
  isIdentifier,
  isStaticTemplateLiteral,
  isStringLiteral,
  resolveLocalHelper,
  resolveSingleWriteExpression,
} from '../ast.js';
import { getDependenciesSanitizePaths } from '../dependency-manifests/dependencies.js';
import { getFullyQualifiedName, importsModule } from '../module.js';
import type { TestCase } from './mocha.js';
import type { FrameworkTestCase } from './test-frameworks.js';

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

function staticPropertyName(property: estree.Node, computed: boolean): string | undefined {
  if (!computed && isIdentifier(property)) {
    return property.name;
  }
  if (isStringLiteral(property)) {
    return property.value;
  }
  if (computed && isStaticTemplateLiteral(property)) {
    return property.quasis[0].value.cooked ?? undefined;
  }
  return undefined;
}

function isContextReference(
  context: Rule.RuleContext,
  expression: estree.Node,
  callback: estree.Function,
): boolean {
  const [parameter] = callback.params;
  const reference = resolveSingleWriteExpression(context, expression);
  if (!isIdentifier(parameter) || !isIdentifier(reference)) {
    return false;
  }
  const variable = getVariableFromName(context, parameter.name, parameter);
  return (
    variable !== undefined &&
    !variable.references.some(ref => ref.isWrite()) &&
    getVariableFromName(context, reference.name, reference) === variable
  );
}

function getDestructuredMethod(
  pattern: estree.Node | undefined,
  binding: estree.Node,
): string | undefined {
  if (pattern?.type !== 'ObjectPattern') {
    return undefined;
  }
  for (const property of pattern.properties) {
    if (property.type === 'Property' && property.value === binding) {
      return staticPropertyName(property.key, property.computed);
    }
  }
  return undefined;
}

function resolveDestructuredMethod(
  context: Rule.RuleContext,
  callee: estree.Identifier,
  callback: estree.Function,
): string | undefined {
  const variable = getVariableFromName(context, callee.name, callee);
  if (variable?.defs.length !== 1) {
    return undefined;
  }
  const [definition] = variable.defs;
  if (
    definition.type === 'Parameter' &&
    definition.node === callback &&
    !variable.references.some(ref => ref.isWrite())
  ) {
    return getDestructuredMethod(callback.params[0], definition.name);
  }
  if (definition.type === 'Variable') {
    const { id, init } = definition.node;
    if (
      init &&
      getUniqueWriteReference(variable) === init &&
      isContextReference(context, init, callback)
    ) {
      return getDestructuredMethod(id, definition.name);
    }
  }
  return undefined;
}

function getAssertionMethod(
  context: Rule.RuleContext,
  callee: estree.Node,
  callback: estree.Function,
): string | undefined {
  const value = resolveSingleWriteExpression(context, callee);
  if (isIdentifier(value)) {
    return resolveDestructuredMethod(context, value, callback);
  }
  if (value.type === 'MemberExpression' && isContextReference(context, value.object, callback)) {
    return staticPropertyName(value.property, value.computed);
  }
  return undefined;
}

export function isAssertion(
  context: Rule.RuleContext,
  node: estree.Node,
  testCase?: FrameworkTestCase,
): boolean {
  if (testCase?.framework !== 'ava' || node.type !== 'CallExpression') {
    return false;
  }
  const { callback } = testCase;
  const callee = resolveSingleWriteExpression(context, node.callee);
  const method = getAssertionMethod(context, callee, callback);
  if (method !== undefined && ASSERTION_METHODS.has(method)) {
    return true;
  }
  if (
    callee.type === 'MemberExpression' &&
    staticPropertyName(callee.property, callee.computed) === 'skip'
  ) {
    const skipped = getAssertionMethod(context, callee.object, callback);
    return skipped !== undefined && ASSERTION_METHODS.has(skipped);
  }
  return false;
}

export function isTSAssertion(
  services: ParserServicesWithTypeInformation,
  node: ts.Node,
  context: Rule.RuleContext,
  testCase?: FrameworkTestCase,
): boolean {
  if (testCase?.framework !== 'ava' || !ts.isCallExpression(node)) {
    return false;
  }
  const mapped = services.tsNodeToESTreeNodeMap.get(node);
  return mapped !== undefined && isAssertion(context, mapped as estree.Node, testCase);
}

export function getAsyncAssertionNode(
  context: Rule.RuleContext,
  node: estree.CallExpression,
  callback: estree.Function,
): estree.Node | null {
  const method = getAssertionMethod(context, node.callee, callback);
  return method === 'throwsAsync' || method === 'notThrowsAsync' ? node.callee : null;
}
