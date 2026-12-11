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
import {
  getObjectPropertyValue,
  getProperty,
  isIdentifier,
  isMethodCall,
  resolveSingleWriteExpression,
} from '../ast.js';
import { getFullyQualifiedName } from '../module.js';

const CASE_GROUPS = ['valid', 'invalid'] as const;
const TYPESCRIPT_ESLINT_RULE_TESTER = '@typescript-eslint.rule-tester.RuleTester';
const ESLINT_RULE_TESTER = 'eslint.RuleTester';

function getRuleTesterRun(context: Rule.RuleContext, call: estree.CallExpression) {
  if (!isMethodCall(call) || call.callee.property.name !== 'run' || !call.arguments[2]) {
    return undefined;
  }

  const receiver = call.callee.object;
  const instance = resolveSingleWriteExpression(context, receiver, true);
  const binding =
    instance.type === 'NewExpression' ? getRuleTesterBinding(context, instance.callee) : undefined;
  if (!binding && !isIdentifier(receiver, 'ruleTester')) {
    return undefined;
  }

  const groups = CASE_GROUPS.map(name =>
    getObjectPropertyValue(call.arguments[2], name, context, true),
  );
  // Preserve support for custom testers with the conventional receiver and a visible case list.
  if (!binding && groups.every(group => group == null)) {
    return undefined;
  }
  return { binding, groups };
}

export function hasRuleTesterCases(
  context: Rule.RuleContext,
  call: estree.CallExpression,
): boolean {
  const run = getRuleTesterRun(context, call);
  return (
    run?.groups.some(
      group =>
        group !== null && (group?.type !== 'ArrayExpression' || group.elements.some(Boolean)),
    ) ?? false
  );
}

export function getRuleTesterCaseModifiers(
  context: Rule.RuleContext,
  call: estree.CallExpression,
  modifier: 'only' | 'skip',
): { node: estree.Node; testCase: estree.Node }[] {
  const run = getRuleTesterRun(context, call);
  if (!run?.binding || (modifier === 'skip' && run.binding !== TYPESCRIPT_ESLINT_RULE_TESTER)) {
    return [];
  }

  const modifiers: { node: estree.Node; testCase: estree.Node }[] = [];
  for (const group of run.groups) {
    const cases = group && resolveSingleWriteExpression(context, group, true);
    if (cases?.type !== 'ArrayExpression') {
      continue;
    }
    for (const element of cases.elements) {
      const finding = getCaseModifier(context, element, modifier);
      if (finding) {
        modifiers.push(finding);
      }
    }
  }
  return modifiers;
}

function getCaseModifier(
  context: Rule.RuleContext,
  element: estree.Expression | estree.SpreadElement | null,
  modifier: 'only' | 'skip',
) {
  if (!element || element.type === 'SpreadElement') {
    return undefined;
  }

  const testCase = resolveSingleWriteExpression(context, element, true);
  const onlyArgument = getOnlyArgument(context, testCase);
  if (modifier === 'only' && onlyArgument) {
    return { node: testCase, testCase };
  }

  const options = resolveSingleWriteExpression(context, onlyArgument ?? testCase, true);
  const value = getObjectPropertyValue(options, modifier, context, true);
  const resolved = value && resolveSingleWriteExpression(context, value, true);
  if (resolved?.type !== 'Literal' || resolved.value !== true) {
    return undefined;
  }

  const property = getProperty(options, modifier, context);
  return property ? { node: property, testCase } : undefined;
}

function getOnlyArgument(context: Rule.RuleContext, testCase: estree.Node) {
  if (
    testCase.type !== 'CallExpression' ||
    !isMethodCall(testCase) ||
    testCase.callee.property.name !== 'only'
  ) {
    return undefined;
  }
  return getRuleTesterBinding(context, testCase.callee.object) ? testCase.arguments[0] : undefined;
}

function getRuleTesterBinding(context: Rule.RuleContext, node: estree.Node) {
  const fqn = getFullyQualifiedName(context, node);
  return fqn === ESLINT_RULE_TESTER || fqn === TYPESCRIPT_ESLINT_RULE_TESTER ? fqn : undefined;
}
