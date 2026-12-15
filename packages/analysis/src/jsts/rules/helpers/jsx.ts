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
import type { TSESTree } from '@typescript-eslint/utils';
import type estree from 'estree';
import type { JSXAttribute } from 'estree-jsx';
import {
  getStaticExpressionValue,
  isTypeScriptExpressionWrapper,
  unwrapTypeScriptExpression,
} from './ast.js';

type ArrayElement = NonNullable<TSESTree.ArrayExpression['elements'][number]>;

export function getJsxShortCircuitNodes(logicalExpression: TSESTree.LogicalExpression) {
  let parent: TSESTree.Node | undefined = logicalExpression.parent;
  while (parent && unwrapTypeScriptExpression(parent) === logicalExpression) {
    parent = parent.parent;
  }
  if (parent?.type === 'JSXExpressionContainer') {
    return flattenJsxShortCircuitNodes(logicalExpression, logicalExpression);
  } else {
    return null;
  }
}

function flattenJsxShortCircuitNodes(
  root: TSESTree.LogicalExpression,
  node: TSESTree.Node,
): TSESTree.LogicalExpression[] | null {
  node = unwrapTypeScriptExpression(node);
  if (
    node.type === 'ConditionalExpression' ||
    (node.type === 'LogicalExpression' && node.operator !== root.operator)
  ) {
    return null;
  } else if (node.type === 'LogicalExpression') {
    const leftNodes = flattenJsxShortCircuitNodes(root, node.left);
    const rightNodes = flattenJsxShortCircuitNodes(root, node.right);
    if (leftNodes == null || rightNodes == null) {
      return null;
    }
    return [...leftNodes, node, ...rightNodes];
  } else {
    return [];
  }
}

/**
 * Checks whether a JSX element has a matching descendant in a rendered child position.
 *
 * This follows JSX children, expressions, conditionals, arrays, TypeScript wrappers, and
 * callbacks passed to map, flatMap, or Array.from. It excludes JSX attributes, non-rendering callbacks,
 * and bare function children.
 */
export function someRenderedJsxDescendant(
  element: TSESTree.JSXElement,
  predicate: (element: TSESTree.JSXElement) => boolean,
  shouldPrune: (element: TSESTree.JSXElement) => boolean = () => false,
): boolean {
  // Grows while iterating: every visited position appends its own rendered positions.
  const pending = renderedChildPositions(element);
  for (const current of pending) {
    if (current.type === 'JSXElement') {
      if (predicate(current)) {
        return true;
      }
      if (shouldPrune(current)) {
        continue;
      }
    }
    pending.push(...renderedChildPositions(current));
  }
  return false;
}

function renderedChildPositions(node: TSESTree.Node): TSESTree.Node[] {
  const unwrapped = unwrapTypeScriptExpression(node);
  if (unwrapped !== node) {
    return [unwrapped];
  }

  switch (node.type) {
    case 'JSXElement':
    case 'JSXFragment':
      return [...node.children];
    case 'JSXExpressionContainer':
      return node.expression.type === 'JSXEmptyExpression' ? [] : [node.expression];
    case 'ConditionalExpression':
    case 'LogicalExpression':
    case 'IfStatement':
      return exclusiveBranchesOf(node);
    case 'SwitchStatement':
      return node.cases.flatMap(switchCase => switchCase.consequent);
    case 'ArrayExpression':
      return node.elements.filter(isArrayElement);
    case 'ChainExpression':
      return [node.expression];
    case 'CallExpression':
      return node.arguments.filter(
        arg => isRenderingCallback(arg) && isArgumentOfRenderingCall(arg),
      );
    case 'ArrowFunctionExpression':
    case 'FunctionExpression':
      // Only a function that something invokes renders; a bare `{() => <B />}` does not.
      return isArgumentOfRenderingCall(node) ? [node.body] : [];
    case 'BlockStatement':
      return [...node.body];
    case 'ReturnStatement':
      return node.argument === null ? [] : [node.argument];
    default:
      return [];
  }
}

// The branch positions of a conditional-rendering expression or statement, of which at most one
// renders at a time.
function exclusiveBranchesOf(
  node: TSESTree.ConditionalExpression | TSESTree.LogicalExpression | TSESTree.IfStatement,
): TSESTree.Node[] {
  switch (node.type) {
    case 'ConditionalExpression':
      return [node.consequent, node.alternate];
    case 'LogicalExpression':
      return renderedLogicalExpressionPositions(node);
    case 'IfStatement':
      return node.alternate === null ? [node.consequent] : [node.consequent, node.alternate];
    default:
      return [];
  }
}

function renderedLogicalExpressionPositions(node: TSESTree.LogicalExpression): TSESTree.Node[] {
  if (node.operator === '&&') {
    return [node.right];
  }
  if (node.operator === '||' || node.operator === '??') {
    return [node.left, node.right];
  }
  return [];
}

/**
 * Returns the shared conditional root when `child` is one of `parent`'s mutually exclusive
 * branches - a ternary/`&&`/`||`/`??` operand, an `if` branch, or a `switch` case body - so that
 * two nodes with the same root are never presented to the user at the same time. Undefined when
 * `parent` isn't a conditional-rendering construct, or `child` isn't one of its branches.
 */
export function getConditionalBranchRoot(
  parent: TSESTree.Node,
  child: TSESTree.Node,
): TSESTree.Node | undefined {
  if (
    (parent.type === 'ConditionalExpression' ||
      parent.type === 'LogicalExpression' ||
      parent.type === 'IfStatement') &&
    exclusiveBranchesOf(parent).includes(child)
  ) {
    return parent;
  }
  if (parent.type === 'SwitchCase' && (parent.consequent as TSESTree.Node[]).includes(child)) {
    // Every case of the same switch is mutually exclusive with every other, so the whole
    // statement - not the individual case - is the shared root two cases are compared against.
    return parent.parent ?? parent;
  }
  return undefined;
}

function isArrayElement(
  element: TSESTree.ArrayExpression['elements'][number],
): element is ArrayElement {
  return element !== null;
}

function isRenderingCallback(
  node: TSESTree.CallExpressionArgument,
): node is TSESTree.FunctionExpression | TSESTree.ArrowFunctionExpression {
  return node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression';
}

// True when a mapping call renders the callback's result in the caller's scope.
export function isArgumentOfRenderingCall(
  node: TSESTree.FunctionExpression | TSESTree.ArrowFunctionExpression,
): boolean {
  const parent = node.parent;
  if (
    parent?.type !== 'CallExpression' ||
    parent.callee.type !== 'MemberExpression' ||
    parent.callee.computed ||
    parent.callee.property.type !== 'Identifier'
  ) {
    return false;
  }

  const { object, property } = parent.callee;
  if (property.name === 'from') {
    return (
      object.type === 'Identifier' &&
      object.name === 'Array' &&
      parent.arguments[0]?.type !== 'SpreadElement' &&
      parent.arguments[1] === node &&
      canRenderArrayResult(parent)
    );
  }
  return (
    (property.name === 'map' || property.name === 'flatMap') && parent.arguments.includes(node)
  );
}

// Follow the array result through expressions that can pass its elements to the caller.
function canRenderArrayResult(node: TSESTree.Node): boolean {
  while (node.parent) {
    const parent: TSESTree.Node = node.parent;
    switch (parent.type) {
      case 'JSXExpressionContainer':
        return parent.parent.type === 'JSXElement' || parent.parent.type === 'JSXFragment';
      case 'ReturnStatement':
        return parent.argument === node;
      case 'ArrowFunctionExpression':
        return parent.body === node;
      case 'ConditionalExpression':
      case 'LogicalExpression':
        if (!exclusiveBranchesOf(parent).includes(node)) {
          return false;
        }
        break;
      case 'SpreadElement':
        if (parent.parent.type !== 'ArrayExpression') {
          return false;
        }
        break;
      case 'ArrayExpression':
      case 'ChainExpression':
        break;
      default:
        if (!isTypeScriptExpressionWrapper(parent) || parent.expression !== node) {
          return false;
        }
    }
    node = parent;
  }
  return false;
}

/**
 * Checks whether a JSX tag-name expression is a plain identifier, optionally restricted to
 * one of the given names. Member (`<Foo.Bar>`) and namespaced (`<svg:rect>`) names never match.
 */
export function isJsxIdentifierNamed(
  name: TSESTree.JSXTagNameExpression | undefined,
  ...values: string[]
): name is TSESTree.JSXIdentifier {
  return name?.type === 'JSXIdentifier' && (values.length === 0 || values.includes(name.name));
}

/**
 * Checks whether a node is a JSX element whose tag is a plain identifier, optionally
 * restricted to one of the given tag names.
 */
export function isJsxElementNamed(
  node: TSESTree.Node | undefined,
  ...tagNames: string[]
): node is TSESTree.JSXElement {
  return node?.type === 'JSXElement' && isJsxIdentifierNamed(node.openingElement.name, ...tagNames);
}

// Resolves a JSX attribute's static string value, treating a non-string literal or boolean
// shorthand as empty; undefined when dynamic.
export function getStaticText(value: JSXAttribute['value']): string | undefined {
  if (value === null) {
    return '';
  }
  if (value.type === 'Literal') {
    return typeof value.value === 'string' ? value.value : '';
  }
  if (value.type === 'JSXExpressionContainer') {
    if (value.expression.type === 'JSXEmptyExpression') {
      return '';
    }
    if (value.expression.type === 'Identifier' && value.expression.name === 'undefined') {
      return '';
    }
    return getStaticExpressionValue(value.expression as estree.Expression);
  }
  // JSXElement / JSXFragment used as an attribute value: not a usable string.
  return '';
}
