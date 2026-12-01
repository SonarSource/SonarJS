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
import { ASTUtils, type TSESLint, type TSESTree } from '@typescript-eslint/utils';
import type { Node, ObjectExpression, Property } from 'estree';
import type { Rule } from 'eslint';
import { ancestorsChain, getNodeParent } from '../helpers/ancestor.js';
import { isLiteral, unwrapTypeScriptExpression } from '../helpers/ast.js';

const NO_BOUNDARY_TYPES = new Set<string>();

/**
 * Gets ancestors including the parent relationship for nodes, innermost-first.
 */
export function getAncestorsWithParent(node: Node): Node[] {
  return ancestorsChain(node as unknown as TSESTree.Node, NO_BOUNDARY_TYPES) as unknown as Node[];
}

/**
 * Extracts the property name from a Property node's key.
 */
function getPropertyKeyName(prop: Node & { type: 'Property'; key: Node }): string | null {
  const { key } = prop;
  if (key.type === 'Identifier') {
    return key.name;
  }
  if (key.type === 'Literal' && typeof key.value === 'string') {
    return key.value;
  }
  return null;
}

/**
 * Collects all property names from an ObjectExpression.
 */
export function collectPropertyNames(objectExpr: Node & { type: 'ObjectExpression' }): Set<string> {
  const propertyNames = new Set<string>();
  for (const prop of objectExpr.properties) {
    if (prop.type === 'Property') {
      const name = getPropertyKeyName(prop);
      if (name !== null) {
        propertyNames.add(name);
      }
    }
  }
  return propertyNames;
}

export function hasDataThenOverride(
  context: Rule.RuleContext,
  node: Node,
  isAcceptedThen?: (property: Property) => boolean,
): boolean {
  const property = getNodeParent(node);
  if (property?.type !== 'Property' || property.key !== node) {
    return false;
  }
  const object = getNodeParent(property);
  return (
    object?.type === 'ObjectExpression' &&
    hasCallableThenOverride(context, object.properties, isAcceptedThen)
  );
}

type ThenOverride = 'none' | 'setter' | 'callable';

function hasCallableThenOverride(
  context: Rule.RuleContext,
  members: ObjectExpression['properties'],
  isAcceptedThen: ((property: Property) => boolean) | undefined,
): boolean {
  // Scan backward to the last `then` value recognized by the exception.
  let laterOverride: ThenOverride = 'none';
  for (let index = members.length - 1; index >= 0; index--) {
    const member = members[index];
    if (member.type === 'SpreadElement') {
      laterOverride = trackSpreadOverride(context, member.argument, laterOverride);
      continue;
    }
    const name = getScopedPropertyName(context, member);
    if (name != null && name !== 'then') {
      continue;
    }
    if (name === 'then' && isNonCallableDataProperty(member)) {
      return laterOverride === 'callable';
    }
    if (name === 'then' && isAcceptedThen?.(member)) {
      return false;
    }
    const override = trackPropertyOverride(member.kind, name === 'then', laterOverride);
    if (override === 'blocked') {
      return false;
    }
    laterOverride = override;
  }
  return false;
}

function trackPropertyOverride(
  kind: Property['kind'],
  isKnownThen: boolean,
  laterOverride: ThenOverride,
): ThenOverride | 'blocked' {
  if (laterOverride === 'callable' || kind === 'get') {
    return 'callable';
  }
  if (kind === 'set') {
    return isKnownThen ? 'setter' : laterOverride;
  }
  if (laterOverride === 'none') {
    return 'callable';
  }
  // A later setter can preserve a getter, but a known data property erases it.
  return isKnownThen ? 'blocked' : laterOverride;
}

function trackSpreadOverride(
  context: Rule.RuleContext,
  argument: Node,
  laterOverride: ThenOverride,
): ThenOverride {
  if (laterOverride !== 'none') {
    return laterOverride;
  }
  const value = unwrapTypeScriptExpression(argument);
  if (value.type !== 'ObjectExpression') {
    return 'callable';
  }
  const mayContainThen = value.properties.some(member => {
    if (member.type === 'SpreadElement') {
      return true;
    }
    const name = getScopedPropertyName(context, member);
    return name == null || name === 'then';
  });
  return mayContainThen ? 'callable' : 'none';
}

function getScopedPropertyName(context: Rule.RuleContext, property: Property): string | null {
  const scope = context.sourceCode.getScope(property) as unknown as TSESLint.Scope.Scope;
  return ASTUtils.getPropertyName(property as TSESTree.Property, scope);
}

function isNonCallableDataProperty(property: Property): boolean {
  const value = unwrapTypeScriptExpression(property.value);
  return (
    property.kind === 'init' &&
    !property.method &&
    (isLiteral(value) || value.type === 'ObjectExpression' || value.type === 'ArrayExpression')
  );
}
