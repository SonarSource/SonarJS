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
import type { Rule, Scope } from 'eslint';
import type estree from 'estree';
import { findFirstMatchingAncestor } from './ancestor.js';
import { flatMap, last } from './collection.js';
import { getFullyQualifiedName } from './module.js';
import { report, toSecondaryLocation } from './location.js';

export type Node = estree.Node | TSESTree.Node;
type ImportDeclarationWithKind = estree.ImportDeclaration & { importKind?: string | null };

const MODULE_DECLARATION_NODES = new Set([
  'ImportDeclaration',
  'ExportNamedDeclaration',
  'ExportDefaultDeclaration',
  'ExportAllDeclaration',
]);

function isModuleDeclaration(
  node: estree.Node | undefined,
): node is
  | estree.ExportAllDeclaration
  | estree.ExportDefaultDeclaration
  | estree.ExportNamedDeclaration
  | estree.ImportDeclaration {
  return node !== undefined && MODULE_DECLARATION_NODES.has(node.type);
}

export type LoopLike =
  | estree.WhileStatement
  | estree.DoWhileStatement
  | estree.ForStatement
  | estree.ForOfStatement
  | estree.ForInStatement;

export type FunctionNodeType =
  estree.FunctionDeclaration | estree.FunctionExpression | estree.ArrowFunctionExpression;

export type StringLiteral = estree.Literal & { value: string };

export const FUNCTION_NODES = [
  'FunctionDeclaration',
  'FunctionExpression',
  'ArrowFunctionExpression',
];

export const functionLike = new Set([
  'FunctionDeclaration',
  'FunctionExpression',
  'ArrowFunctionExpression',
  'MethodDefinition',
]);

export function isFunctionExpression(
  node: TSESTree.Node | undefined,
): node is TSESTree.FunctionExpression {
  return node?.type === 'FunctionExpression';
}

export function isFunctionDeclaration(
  node: TSESTree.Node | undefined,
): node is TSESTree.FunctionDeclaration {
  return node?.type === 'FunctionDeclaration';
}

export function isArrowFunctionExpression(
  node: TSESTree.Node | undefined,
): node is TSESTree.ArrowFunctionExpression {
  return node?.type === 'ArrowFunctionExpression';
}

export function isIdentifier(
  node: Node | undefined,
  ...values: string[]
): node is estree.Identifier {
  return node?.type === 'Identifier' && (values.length === 0 || values.includes(node.name));
}

export function isCallResult(
  node: estree.Expression | estree.Super,
): node is estree.CallExpression {
  if (node.type === 'ChainExpression') {
    return isCallResult(node.expression);
  }
  return node.type === 'CallExpression';
}

export function isTypeOnlyImport(node: estree.ImportDeclaration): boolean {
  return (node as ImportDeclarationWithKind).importKind === 'type';
}

/**
 * Whether a single specifier is type-only, as in `import { type A } from 'module'`.
 */
function isTypeOnlyImportSpecifier(specifier: TSESTree.ImportClause): boolean {
  return specifier.type === 'ImportSpecifier' && specifier.importKind === 'type';
}

/**
 * Whether an import declaration brings nothing into the runtime, either because the whole
 * declaration is type-only (`import type A from 'module'`) or because every one of its
 * specifiers is (`import { type A, type B } from 'module'`).
 *
 * A declaration without specifiers is a side-effect import, hence a runtime one.
 */
export function isTypeOnlyImportDeclaration(node: estree.ImportDeclaration): boolean {
  const specifiers = node.specifiers as TSESTree.ImportClause[];

  return (
    isTypeOnlyImport(node) || (specifiers.length > 0 && specifiers.every(isTypeOnlyImportSpecifier))
  );
}

export function getProgramStatements(program: estree.Program) {
  return program.body.filter((node): node is estree.Statement => !isModuleDeclaration(node));
}
export function isIfStatement(node: Node | undefined): node is TSESTree.IfStatement {
  return node?.type === 'IfStatement';
}

export function isMemberWithProperty(node: estree.Node, ...values: string[]) {
  return node.type === 'MemberExpression' && isIdentifier(node.property, ...values);
}

export function isThrowStatement(node: Node | undefined): node is TSESTree.ThrowStatement {
  return node?.type === 'ThrowStatement';
}

export function isMemberExpression(
  node: estree.Node,
  objectValue: string,
  ...propertyValue: string[]
) {
  if (node.type === 'MemberExpression') {
    const { object, property } = node;
    if (isIdentifier(object, objectValue) && isIdentifier(property, ...propertyValue)) {
      return true;
    }
  }

  return false;
}

export function isLogicalExpression(
  node: TSESTree.Node | undefined,
): node is TSESTree.LogicalExpression {
  return node?.type === 'LogicalExpression';
}

export function isBinaryPlus(
  node: estree.Node,
): node is estree.BinaryExpression & { operator: '+' } {
  return node.type === 'BinaryExpression' && node.operator === '+';
}

export function isArrayExpression(node: estree.Node | undefined): node is estree.ArrayExpression {
  return node?.type === 'ArrayExpression';
}

export function isTypeScriptExpressionWrapper(
  node: TSESTree.Node,
): node is TSESTree.Node & { expression: TSESTree.Expression } {
  return (
    node.type === 'TSNonNullExpression' ||
    node.type === 'TSAsExpression' ||
    node.type === 'TSSatisfiesExpression' ||
    node.type === 'TSTypeAssertion'
  );
}

export function unwrapTypeScriptExpression<T extends Node>(node: T): T {
  let unwrapped = node as unknown as TSESTree.Node;
  while (isTypeScriptExpressionWrapper(unwrapped)) {
    unwrapped = unwrapped.expression;
  }
  return unwrapped as unknown as T;
}

/**
 * Returns whether an expression belongs to an optional chain, without crossing
 * a chain boundary created by parentheses.
 */
export function isInOptionalChain(node: TSESTree.Node): boolean {
  let current = unwrapTypeScriptExpression(node);
  while (current.type === 'MemberExpression' || current.type === 'CallExpression') {
    if (current.optional) {
      return true;
    }
    if (current.type === 'MemberExpression') {
      current = unwrapTypeScriptExpression(current.object);
    } else if (current.callee.type !== 'Super') {
      current = unwrapTypeScriptExpression(current.callee);
    } else {
      return false;
    }
  }
  return false;
}

export function isRequireModule(node: estree.CallExpression, ...moduleNames: string[]) {
  if (isIdentifier(node.callee, 'require') && node.arguments.length === 1) {
    const argument = node.arguments[0];
    if (argument.type === 'Literal') {
      return moduleNames.includes(String(argument.value));
    }
  }

  return false;
}

export function isMethodInvocation(
  callExpression: estree.CallExpression,
  objectIdentifierName: string,
  methodName: string,
  minArgs: number,
): boolean {
  return (
    callExpression.callee.type === 'MemberExpression' &&
    isIdentifier(callExpression.callee.object, objectIdentifierName) &&
    isIdentifier(callExpression.callee.property, methodName) &&
    callExpression.callee.property.type === 'Identifier' &&
    callExpression.arguments.length >= minArgs
  );
}

/**
 * Checks whether a node is a call to the static method `objectName.methodName(...)`,
 * e.g. `JSON.stringify(...)`.
 *
 * The receiver must be a plain, non-computed member access on an identifier named
 * `objectName`; the argument count is not constrained, so callers that care about
 * arity (e.g. exactly one argument) should check `node.arguments.length` themselves.
 * Does not match computed access such as `JSON['stringify'](...)`, and the match is
 * purely syntactic on the identifier name (a shadowing local `objectName` still matches).
 */
export function isStaticMethodCall(
  node: estree.Node,
  objectName: string,
  methodName: string,
): node is estree.CallExpression {
  return (
    node.type === 'CallExpression' &&
    node.callee.type === 'MemberExpression' &&
    !node.callee.computed &&
    isIdentifier(node.callee.object, objectName) &&
    isIdentifier(node.callee.property, methodName)
  );
}

export function isFunctionCall(
  node: estree.Node,
): node is estree.CallExpression & { callee: estree.Identifier } {
  return node.type === 'CallExpression' && node.callee.type === 'Identifier';
}

export function isMethodCall(callExpr: estree.CallExpression): callExpr is estree.CallExpression & {
  callee: estree.MemberExpression & { property: estree.Identifier };
} {
  return (
    callExpr.callee.type === 'MemberExpression' &&
    !callExpr.callee.computed &&
    callExpr.callee.property.type === 'Identifier'
  );
}

export function isCallingMethod(
  callExpr: estree.CallExpression,
  arity: number,
  ...methodNames: string[]
): callExpr is estree.CallExpression & {
  callee: estree.MemberExpression & { property: estree.Identifier };
} {
  return (
    isMethodCall(callExpr) &&
    callExpr.arguments.length === arity &&
    methodNames.includes(callExpr.callee.property.name)
  );
}

export function isModuleExports(node: estree.Node): boolean {
  return (
    node.type === 'MemberExpression' &&
    node.object.type === 'Identifier' &&
    node.object.name === 'module' &&
    node.property.type === 'Identifier' &&
    node.property.name === 'exports'
  );
}

export function isFunctionNode(node: estree.Node): node is FunctionNodeType {
  return FUNCTION_NODES.includes(node.type);
}

const LOOP_TYPES: Record<LoopLike['type'], true> = {
  WhileStatement: true,
  DoWhileStatement: true,
  ForStatement: true,
  ForOfStatement: true,
  ForInStatement: true,
};

export function isLoopLike(node: estree.Node): node is LoopLike {
  return node.type in LOOP_TYPES;
}

/**
 * Returns whether a node shares its start or end line with an enclosing
 * template literal.
 */
export function isOnEnclosingTemplateDelimiterLine(node: TSESTree.Node) {
  if (!node.loc) {
    return false;
  }

  const enclosingTemplate = findFirstMatchingAncestor(
    node,
    ancestor => ancestor.type === 'TemplateLiteral',
  );
  return (
    node.loc.start.line === enclosingTemplate?.loc?.start.line ||
    node.loc.end.line === enclosingTemplate?.loc?.end.line
  );
}

// we have similar function in eslint-plugin-sonarjs, however this one accepts null
// eventually we should update eslint-plugin-sonarjs
export function isLiteral(n: estree.Node | null): n is estree.Literal {
  return n?.type === 'Literal';
}

export function isNullLiteral(n: estree.Node): boolean {
  return isLiteral(n) && n.value === null;
}

export function isFalseLiteral(n: estree.Node): boolean {
  return isLiteral(n) && n.value === false;
}

export function isUndefined(node: Node): boolean {
  return node.type === 'Identifier' && node.name === 'undefined';
}

/**
 * Detect expression statements like the following:
 *  myArray[1] = 42;
 *  myArray[1] += 42;
 *  myObj.prop1 = 3;
 *  myObj.prop1 += 3;
 */
export function isElementWrite(
  statement: estree.ExpressionStatement,
  ref: Scope.Reference,
  recursive = true,
): boolean {
  if (statement.expression?.type === 'AssignmentExpression') {
    const assignmentExpression = statement.expression;
    const lhs = assignmentExpression.left;
    return isMemberExpressionReference(lhs, ref, recursive);
  }
  return false;
}

function isMemberExpressionReference(
  lhs: estree.Node,
  ref: Scope.Reference,
  recursive = true,
): boolean {
  return (
    lhs.type === 'MemberExpression' &&
    (isReferenceTo(ref, lhs.object) ||
      (recursive && isMemberExpressionReference(lhs.object, ref, recursive)))
  );
}

export function isReferenceTo(ref: Scope.Reference, node: estree.Node) {
  return node.type === 'Identifier' && node === ref.identifier;
}

export function getUniqueWriteUsage(context: Rule.RuleContext, name: string, node: estree.Node) {
  const variable = getVariableFromName(context, name, node);
  return getUniqueWriteReference(variable);
}

export function getUniqueWriteReference(
  variable: Scope.Variable | undefined,
): estree.Node | undefined {
  if (variable) {
    const writeReferences = variable.references.filter(reference => reference.isWrite());
    if (writeReferences.length === 1 && writeReferences[0].writeExpr) {
      return writeReferences[0].writeExpr;
    }
  }
  return undefined;
}

/**
 * Unwraps TypeScript expressions and follows single-write variable aliases. Parameter defaults
 * and destructured bindings are not values of the whole binding, so they remain unresolved.
 * Self-referencing and mutually-referencing aliases terminate at an unresolved identifier.
 * With onlyInitializers, separate assignments and hoisted var bindings remain unresolved.
 */
export function resolveSingleWriteExpression(
  context: Rule.RuleContext,
  node: TSESTree.Node,
  onlyInitializers?: boolean,
): TSESTree.Node;
export function resolveSingleWriteExpression(
  context: Rule.RuleContext,
  node: estree.Node,
  onlyInitializers?: boolean,
): estree.Node;
export function resolveSingleWriteExpression(
  context: Rule.RuleContext,
  node: Node,
  onlyInitializers = false,
): Node {
  const seen = new Set<Node>();
  let value = unwrapTypeScriptExpression(node);
  while (value.type === 'Identifier' && !seen.has(value)) {
    seen.add(value);
    const variable = getVariableFromName(context, value.name, value as estree.Node);
    const definition = variable?.defs[0];
    if (
      variable?.defs.length !== 1 ||
      definition?.type !== 'Variable' ||
      definition.node.id.type !== 'Identifier'
    ) {
      break;
    }
    const write = getUniqueWriteReference(variable);
    if (
      !write ||
      (onlyInitializers &&
        (definition.parent.kind === 'var' ||
          write !== definition.node.init ||
          !isInitializerBeforeReference(context, definition.node, value as estree.Node)))
    ) {
      break;
    }
    value = unwrapTypeScriptExpression(write);
  }
  return value;
}

function isInitializerBeforeReference(
  context: Rule.RuleContext,
  declaration: estree.VariableDeclarator,
  reference: estree.Node,
): boolean {
  const ancestors = context.sourceCode
    .getAncestors(declaration)
    .filter(ancestor => ancestor.type !== 'ExportNamedDeclaration');
  const container = last(ancestors.slice(0, -1));
  return (
    container !== undefined &&
    ['Program', 'BlockStatement', 'SwitchCase', 'StaticBlock', 'TSModuleBlock'].includes(
      container.type,
    ) &&
    context.sourceCode.getAncestors(reference).includes(container) &&
    declaration.range !== undefined &&
    reference.range !== undefined &&
    declaration.range[1] < reference.range[0]
  );
}

/**
 * Returns all read references reachable from `scope`, including nested scopes.
 */
export function collectReferences(scope: Scope.Scope): Scope.Reference[] {
  return [
    ...scope.references.filter(reference => reference.isRead()),
    ...scope.childScopes.flatMap(collectReferences),
  ];
}

export function getUniqueWriteUsageOrNode(
  context: Rule.RuleContext,
  node: estree.Node,
  recursive = false,
): estree.Node {
  if (!recursive) {
    if (node.type === 'Identifier') {
      const usage = getUniqueWriteUsage(context, node.name, node);
      return usage ?? node;
    }
    return node;
  }
  // Iterate instead of recursing, guarding against cycles that self-referencing
  // or mutually-referencing variables (e.g. `let a = a;` or `let a = b, b = a;`)
  // would otherwise turn into infinite recursion / stack overflow.
  const visited = new Set<estree.Node>();
  let current = node;
  while (current.type === 'Identifier' && !visited.has(current)) {
    visited.add(current);
    const usage = getUniqueWriteUsage(context, current.name, current);
    if (!usage) {
      return current;
    }
    current = usage;
  }
  return current;
}

export function getValueOfExpression<T extends estree.Node['type']>(
  context: Rule.RuleContext,
  expr: estree.Node | undefined | null,
  type: T,
  recursive = false,
): Extract<estree.Node, { type: T }> | undefined {
  if (!expr) {
    return undefined;
  }
  if (isNodeType(expr, type)) {
    return expr;
  }
  if (expr.type === 'Identifier') {
    const usage = getUniqueWriteUsage(context, expr.name, expr);
    if (usage) {
      if (isNodeType(usage, type)) {
        return usage;
      }
      if (recursive) {
        return getValueOfExpression(context, usage, type, true);
      }
    }
  }

  return undefined;
}

// see https://stackoverflow.com/questions/64262105/narrowing-return-value-of-function-based-on-argument
function isNodeType<T extends Node['type']>(
  node: Node,
  type: T,
): node is Extract<Node, { type: T }> {
  return node.type === type;
}

/**
 * for `x = 42` or `let x = 42` when visiting '42' returns 'x' variable
 */
export function getLhsVariable(
  context: Rule.RuleContext,
  node: estree.Node,
): Scope.Variable | undefined {
  const ancestors = context.sourceCode.getAncestors(node);
  const parent = last(ancestors);
  let formIdentifier: estree.Identifier | undefined;
  if (parent.type === 'VariableDeclarator' && parent.id.type === 'Identifier') {
    formIdentifier = parent.id;
  } else if (parent.type === 'AssignmentExpression' && parent.left.type === 'Identifier') {
    formIdentifier = parent.left;
  }
  if (formIdentifier) {
    return getVariableFromName(context, formIdentifier.name, node);
  }

  return undefined;
}

export function getVariableFromScope(scope: Scope.Scope | null, name: string) {
  let variable;
  while (variable == null && scope != null) {
    variable = scope.variables.find(value => value.name === name);
    scope = scope.upper;
  }
  return variable;
}

export function getVariableFromName(context: Rule.RuleContext, name: string, node: estree.Node) {
  const scope: Scope.Scope | null = context.sourceCode.getScope(node);
  return getVariableFromScope(scope, name);
}

/**
 * Takes array of arguments. Keeps following variable definitions
 * and unpacking arrays as long as possible. Returns flattened
 * array with all collected nodes.
 *
 * A usage example should clarify why this might be useful.
 * According to ExpressJs `app.use` spec, the arguments can be:
 *
 * - A middleware function.
 * - A series of middleware functions (separated by commas).
 * - An array of middleware functions.
 * - A combination of all of the above.
 *
 * This means that methods like `app.use` accept variable arguments,
 * but also arrays, or combinations thereof. This methods helps
 * to flatten out such complicated composed argument lists.
 */
export function flattenArgs(context: Rule.RuleContext, args: estree.Node[]): estree.Node[] {
  // Invokes `getUniqueWriteUsageOrNode` at most once, from then on
  // only flattens arrays.
  function recHelper(nodePossiblyIdentifier: estree.Node): estree.Node[] {
    const n = getUniqueWriteUsageOrNode(context, nodePossiblyIdentifier);
    if (n.type === 'ArrayExpression') {
      return flatMap(n.elements as estree.Node[], recHelper);
    } else {
      return [n];
    }
  }

  return flatMap(args, recHelper);
}

export function resolveIdentifiers(
  node: TSESTree.Node,
  acceptShorthand = false,
): TSESTree.Identifier[] {
  const identifiers: TSESTree.Identifier[] = [];
  resolveIdentifiersAcc(node, identifiers, acceptShorthand);
  return identifiers;
}

function resolveIdentifiersAcc(
  node: TSESTree.Node,
  identifiers: TSESTree.Identifier[],
  acceptShorthand: boolean,
): void {
  if (!node) {
    return;
  }
  switch (node.type) {
    case 'Identifier':
      identifiers.push(node);
      break;
    case 'ObjectPattern':
      for (const prop of node.properties) {
        resolveIdentifiersAcc(prop, identifiers, acceptShorthand);
      }
      break;
    case 'ArrayPattern':
      for (const elem of node.elements) {
        elem && resolveIdentifiersAcc(elem, identifiers, acceptShorthand);
      }
      break;
    case 'Property':
      if (acceptShorthand || !node.shorthand) {
        resolveIdentifiersAcc(node.value, identifiers, acceptShorthand);
      }
      break;
    case 'RestElement':
      resolveIdentifiersAcc(node.argument, identifiers, acceptShorthand);
      break;
    case 'AssignmentPattern':
      resolveIdentifiersAcc(node.left, identifiers, acceptShorthand);
      break;
    case 'TSParameterProperty':
      resolveIdentifiersAcc(node.parameter, identifiers, acceptShorthand);
      break;
  }
}

export function getPropertyWithValue(
  context: Rule.RuleContext,
  objectExpression: estree.ObjectExpression,
  propertyName: string,
  propertyValue: estree.Literal['value'],
): estree.Property | undefined {
  const maybeProperty = getProperty(objectExpression, propertyName, context);
  if (maybeProperty) {
    const maybePropertyValue = getValueOfExpression(context, maybeProperty.value, 'Literal');
    if (maybePropertyValue?.value === propertyValue) {
      return maybeProperty;
    }
  }
  return undefined;
}

function getPropertyFromSpreadElement(
  spreadElement: estree.SpreadElement,
  key: string,
  ctx: Rule.RuleContext,
  seen: Set<estree.Node> | undefined,
): estree.Property | null | undefined {
  const props = getValueOfExpression(ctx, spreadElement.argument, 'ObjectExpression');
  const recursiveDefinition = findFirstMatchingAncestor(
    spreadElement.argument as TSESTree.Node,
    node => node === props,
  );
  // `seen` additionally cuts mutually recursive definitions (`const a = {...b}; const b = {...a}`),
  // which `recursiveDefinition` cannot see because neither object is an ancestor of the other.
  if (recursiveDefinition || props === undefined || seen?.has(props)) {
    return undefined;
  }
  const chain = seen ?? new Set<estree.Node>();
  chain.add(props);
  const property = getProperty(props, key, ctx, chain);
  chain.delete(props);
  return property;
}

/**
 * Retrieves the property with the specified key from the given node.
 * @returns The property if found, or null if not found, or undefined if property not found and one of the properties
 * is an unresolved SpreadElement.
 * @param seen objects already being traversed on the current spread chain; callers never pass it.
 */
export function getProperty(
  expr: estree.Node | undefined | null,
  key: string,
  ctx: Rule.RuleContext,
  seen?: Set<estree.Node>,
): estree.Property | null | undefined {
  if (expr?.type !== 'ObjectExpression') {
    return null;
  }
  let unresolvedSpreadElement = false;
  for (let i = expr.properties.length - 1; i >= 0; --i) {
    const property = expr.properties[i];
    if (isProperty(property, key)) {
      return property;
    }
    if (property.type === 'SpreadElement') {
      const prop = getPropertyFromSpreadElement(property, key, ctx, seen);
      if (prop === undefined) {
        unresolvedSpreadElement = true;
      } else if (prop !== null) {
        return prop;
      }
    }
  }
  if (unresolvedSpreadElement) {
    return undefined;
  }
  return null;

  function isProperty(node: estree.Node, key: string): node is estree.Property {
    return (
      node.type === 'Property' &&
      (isIdentifier(node.key, key) || (isStringLiteral(node.key) && node.key.value === key))
    );
  }
}

export function resolveFromFunctionReference(
  context: Rule.RuleContext,
  functionIdentifier: estree.Identifier,
) {
  const { scopeManager } = context.sourceCode;
  for (const scope of scopeManager.scopes) {
    const reference = scope.references.find(r => r.identifier === functionIdentifier);
    if (
      reference?.resolved?.defs.length === 1 &&
      reference.resolved.defs[0].type === 'FunctionName'
    ) {
      return reference.resolved.defs[0].node;
    }
  }
  return null;
}

export function resolveFunction(
  context: Rule.RuleContext,
  node: estree.Node,
): estree.Function | null {
  if (isFunctionNode(node)) {
    return node;
  } else if (node.type === 'Identifier') {
    return resolveFromFunctionReference(context, node);
  } else {
    return null;
  }
}

/**
 * Resolve a call target only when it names one local function definition.
 * Accept a function declaration with no writes to its binding.
 * Accept a function expression or arrow with one initializer write.
 * Reject imported functions, aliases, and reassigned helpers.
 */
export function resolveLocalHelper(
  context: Rule.RuleContext,
  identifier: estree.Identifier,
): estree.Function | undefined {
  const variable = getVariableFromName(context, identifier.name, identifier);
  if (variable?.defs.length !== 1) {
    return undefined;
  }
  const definition = variable.defs[0];
  if (
    definition.type === 'FunctionName' &&
    definition.node.type === 'FunctionDeclaration' &&
    !variable.references.some(reference => reference.isWrite())
  ) {
    return definition.node;
  }
  if (definition.type === 'Variable') {
    const initializer = (definition.node as estree.VariableDeclarator).init;
    if (
      (initializer?.type === 'FunctionExpression' ||
        initializer?.type === 'ArrowFunctionExpression') &&
      getUniqueWriteReference(variable) === initializer
    ) {
      return initializer;
    }
  }
  return undefined;
}

/**
 * Accept an expression body or one return statement. More complex control flow needs type information.
 */
export function getReturnedExpression(factory: estree.Function): estree.Expression | undefined;
export function getReturnedExpression(
  factory: TSESTree.FunctionLike,
): TSESTree.Expression | undefined;
export function getReturnedExpression(
  factory: estree.Function | TSESTree.FunctionLike,
): estree.Expression | TSESTree.Expression | undefined {
  const body = factory.body;
  if (!body) {
    return undefined;
  }
  if (body.type !== 'BlockStatement') {
    return body as estree.Expression | TSESTree.Expression;
  }
  const [statement] = body.body;
  return body.body.length === 1 && statement.type === 'ReturnStatement'
    ? (statement.argument ?? undefined)
    : undefined;
}

export function checkSensitiveCall(
  context: Rule.RuleContext,
  callExpression: estree.CallExpression,
  sensitiveArgumentIndex: number,
  sensitiveProperty: string,
  sensitivePropertyValue: boolean,
  message: string,
) {
  if (callExpression.arguments.length < sensitiveArgumentIndex + 1) {
    return;
  }
  const sensitiveArgument = callExpression.arguments[sensitiveArgumentIndex];
  const options = getValueOfExpression(context, sensitiveArgument, 'ObjectExpression');
  if (!options) {
    return;
  }
  const unsafeProperty = getPropertyWithValue(
    context,
    options,
    sensitiveProperty,
    sensitivePropertyValue,
  );
  if (unsafeProperty) {
    report(
      context,
      {
        node: callExpression.callee,
        message,
      },
      [toSecondaryLocation(unsafeProperty)],
    );
  }
}

export function isStringLiteral(node: estree.Node): node is StringLiteral {
  return isLiteral(node) && typeof node.value === 'string';
}

// checks if a call expression has a string literal as first argument
export function hasStringFirstArgument(node: estree.CallExpression): boolean {
  const firstArgument = node.arguments[0];
  return (
    firstArgument !== undefined &&
    (isStringLiteral(firstArgument) || firstArgument.type === 'TemplateLiteral')
  );
}

export function isBooleanLiteral(node: estree.Node): node is estree.Literal & { value: boolean } {
  return isLiteral(node) && typeof node.value === 'boolean';
}

export function isNumberLiteral(node: estree.Node): node is estree.Literal & { value: number } {
  return isLiteral(node) && typeof node.value === 'number';
}

export function isRegexLiteral(node: estree.Node): node is estree.RegExpLiteral {
  return node.type === 'Literal' && node.value instanceof RegExp;
}

/**
 * Checks if the node is of the form: foo.bar
 *
 * @param node
 * @returns
 */
export function isDotNotation(
  node: estree.Node,
): node is estree.MemberExpression & { property: estree.Identifier } {
  return node.type === 'MemberExpression' && !node.computed && node.property.type === 'Identifier';
}

/**
 * Checks if the node is of the form: foo["bar"]
 *
 * @param node
 * @returns
 */
export function isIndexNotation(
  node: estree.Node,
): node is estree.MemberExpression & { property: StringLiteral } {
  return node.type === 'MemberExpression' && node.computed && isStringLiteral(node.property);
}

export function isObjectDestructuring(
  node: estree.Node,
): node is
  | (estree.VariableDeclarator & { id: estree.ObjectPattern })
  | (estree.AssignmentExpression & { left: estree.ObjectPattern }) {
  return (
    (node.type === 'VariableDeclarator' && node.id.type === 'ObjectPattern') ||
    (node.type === 'AssignmentExpression' && node.left.type === 'ObjectPattern')
  );
}

export function isStaticTemplateLiteral(node: estree.Node): node is estree.TemplateLiteral {
  return (
    node.type === 'TemplateLiteral' && node.expressions.length === 0 && node.quasis.length === 1
  );
}

// undefined if the template literal has a ${...} part, e.g. `/posts/${id}`, we can't know its value.
export function cookTemplateLiteral(node: estree.TemplateLiteral): string | undefined {
  if (!isStaticTemplateLiteral(node)) {
    return undefined;
  }
  return node.quasis[0].value.cooked ?? undefined;
}

// Resolves a literal or expression-free template literal to its static string; undefined when dynamic.
export function getStaticExpressionValue(expression: estree.Expression): string | undefined {
  if (expression.type === 'Literal') {
    const { value } = expression;
    if (typeof value === 'string') {
      return value;
    }
    // Numbers render as visible text; null/booleans render nothing.
    return typeof value === 'number' || typeof value === 'bigint' ? String(value) : '';
  }
  if (expression.type === 'TemplateLiteral') {
    return cookTemplateLiteral(expression);
  }
  return undefined;
}

// Test for raw expressions like: String.raw`c:\foo\bar.txt` that corresponds to 'c:\\foo\\bar.txt'
export function isSimpleRawString(node: estree.Node): node is estree.TaggedTemplateExpression {
  return (
    node.type === 'TaggedTemplateExpression' &&
    isDotNotation(node.tag) &&
    isIdentifier(node.tag.object, 'String') &&
    isIdentifier(node.tag.property, 'raw') &&
    isStaticTemplateLiteral(node.quasi)
  );
}

// In simple raw strings, the literal value is: node.quasi.quasis[0].value.raw
// This function fails if isSimpleRawString() is not returning true for the node.
export function getSimpleRawStringValue(node: estree.TaggedTemplateExpression) {
  return node.quasi.quasis[0].value.raw;
}

export function isThisExpression(node: estree.Node): node is estree.ThisExpression {
  return node.type === 'ThisExpression';
}

export function isProperty(node: estree.Node): node is estree.Property {
  return node.type === 'Property';
}

/**
 * Check if an identifier has no known value, meaning:
 *
 * - It's not imported/required
 * - Defined variable without any write references (function parameter?)
 * - Non-defined variable (a possible global?)
 *
 * @param node Node to check
 * @param ctx Rule context
 */
export function isUnresolved(node: estree.Node | undefined | null, ctx: Rule.RuleContext): boolean {
  if (!node || getFullyQualifiedName(ctx, node) || isUndefined(node)) {
    return false;
  }
  let nodeToCheck: estree.Node = node;
  while (nodeToCheck.type === 'MemberExpression') {
    nodeToCheck = nodeToCheck.object;
  }

  if (nodeToCheck.type === 'Identifier') {
    const variable = getVariableFromName(ctx, nodeToCheck.name, node);
    const writeReferences = variable?.references.filter(reference => reference.isWrite());
    if (!variable || !writeReferences?.length) {
      return true;
    }
  }
  return false;
}

export function hasParent(node: estree.Node): node is estree.Node & Rule.NodeParentExtension {
  return 'parent' in node && node.parent !== null;
}

/**
 * Checks if a function node has a type predicate return type (`: x is Type`).
 */
export function hasTypePredicateReturn(node: estree.Node): boolean {
  if (isFunctionNode(node)) {
    const tsNode = node as unknown as TSESTree.FunctionDeclaration;
    return tsNode.returnType?.typeAnnotation?.type === 'TSTypePredicate';
  }
  return false;
}

/**
 * Finds the last effective data property, resolving single-write aliases and spreads.
 * Returns null when absent and undefined when an unknown override prevents resolution.
 * Variable resolution does not track mutations of the referenced object.
 * With onlyInitializers, resolve aliases only from declaration initializers.
 */
export function getObjectPropertyValue(
  argument: TSESTree.Node | null | undefined,
  name: string,
  context: Rule.RuleContext,
  onlyInitializers?: boolean,
): TSESTree.Node | null | undefined;
export function getObjectPropertyValue(
  argument: estree.Node | null | undefined,
  name: string,
  context: Rule.RuleContext,
  onlyInitializers?: boolean,
): estree.Node | null | undefined;
export function getObjectPropertyValue(
  argument: Node | null | undefined,
  name: string,
  context: Rule.RuleContext,
  onlyInitializers = false,
): Node | null | undefined {
  return getObjectPropertyValueImpl(
    argument as TSESTree.Node | null | undefined,
    name,
    context,
    onlyInitializers,
  );
}

function getObjectPropertyValueImpl(
  argument: TSESTree.Node | null | undefined,
  name: string,
  context: Rule.RuleContext,
  onlyInitializers: boolean,
  seen: Set<TSESTree.Node> = new Set(),
): TSESTree.Node | null | undefined {
  if (!argument) {
    return null;
  }
  const value = resolveSingleWriteExpression(context, argument, onlyInitializers);
  if (['Literal', 'TemplateLiteral', 'ArrayExpression'].includes(value.type)) {
    return null;
  }
  if (value.type !== 'ObjectExpression' || seen.has(value)) {
    return undefined;
  }
  seen.add(value);
  for (let i = value.properties.length - 1; i >= 0; i--) {
    const property = value.properties[i];
    const result =
      property.type === 'SpreadElement'
        ? getObjectPropertyValueImpl(property.argument, name, context, onlyInitializers, seen)
        : getPropertyValue(property, name, context, onlyInitializers);
    if (result !== null) {
      return result;
    }
  }
  seen.delete(value);
  return null;
}

function getPropertyValue(
  property: TSESTree.Property,
  name: string,
  context: Rule.RuleContext,
  onlyInitializers: boolean,
): TSESTree.Node | null | undefined {
  const key = property.computed
    ? resolveSingleWriteExpression(context, property.key, onlyInitializers)
    : property.key;
  const matchesName =
    key.type === 'Literal'
      ? key.value === name
      : !property.computed && key.type === 'Identifier' && key.name === name;
  if (matchesName) {
    return property.kind === 'init' && !property.method ? property.value : undefined;
  }
  if (property.computed && key.type !== 'Literal') {
    return undefined;
  }
  return null;
}
