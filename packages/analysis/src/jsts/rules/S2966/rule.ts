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
// https://sonarsource.github.io/rspec/#/rspec/S2966/javascript

import type { TSESTree } from '@typescript-eslint/utils';
import type { Rule } from 'eslint';
import ts from 'typescript';
import { rules } from '../external/typescript-eslint/index.js';
import { findFirstMatchingLocalAncestor } from '../helpers/ancestor.js';
import { getVariableFromName } from '../helpers/ast.js';
import { interceptReport } from '../helpers/decorators/interceptor.js';
import { generateMeta } from '../helpers/generate-meta.js';
import { isRequiredParserServices } from '../helpers/parser-services.js';
import { isNullOrUndefinedType } from '../helpers/type.js';
import * as meta from './generated-meta.js';

const upstream = rules[meta.eslintId];

export const rule = interceptReport(
  { ...upstream, meta: generateMeta(meta, upstream.meta) },
  (context, descriptor) => {
    const { suggest, ...report } = descriptor;
    const services = context.sourceCode.parserServices;
    const assertion = 'node' in report ? (report.node as TSESTree.Node) : undefined;
    if (
      suggest?.length &&
      assertion?.type === 'TSNonNullExpression' &&
      isRequiredParserServices(services) &&
      canUseOptionalChain(
        services.esTreeNodeToTSNodeMap.get(assertion),
        services.program.getTypeChecker(),
      ) &&
      !hasPriorWriteOrGuard(context, assertion.expression)
    ) {
      context.report(descriptor);
      return;
    }
    context.report(report);
  },
);

function canUseOptionalChain(node: ts.NonNullExpression, checker: ts.TypeChecker): boolean {
  // A non-null assertion can also bypass definite assignment checks.
  const receiver = checker.getTypeAtLocation(node.expression);
  if (!receiver.isUnion() || !receiver.types.some(isNullOrUndefinedType)) {
    return false;
  }

  // Inside x!, TypeScript can return the declared union even when flow
  // analysis narrowed x to null. In that case x?.property fails on never.
  const declaration = checker.getSymbolAtLocation(node.expression)?.valueDeclaration;
  if (
    declaration &&
    ts.isVariableDeclaration(declaration) &&
    (!declaration.initializer ||
      isNullOrUndefinedType(checker.getTypeAtLocation(declaration.initializer)))
  ) {
    return false;
  }

  return acceptsUndefined(node, checker);
}

function acceptsUndefined(node: ts.NonNullExpression, checker: ts.TypeChecker): boolean {
  // Follow the chain that would short-circuit. Parentheses end the chain,
  // so (x?.method)() still tries to call a possibly undefined value.
  let result: ts.Expression = node;
  let parent = result.parent;
  while (
    (ts.isPropertyAccessExpression(parent) ||
      ts.isElementAccessExpression(parent) ||
      ts.isCallExpression(parent)) &&
    parent.expression === result
  ) {
    if (ts.isPropertyAccessExpression(parent) && ts.isPrivateIdentifier(parent.name)) {
      return false;
    }
    result = parent;
    parent = result.parent;
  }

  if (ts.isExpressionStatement(parent)) {
    return true;
  }
  if (
    ts.isBinaryExpression(parent) &&
    parent.left === result &&
    parent.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken
  ) {
    // Optional chaining can make a previously unreachable fallback widen the result.
    return checker.isTypeAssignableTo(
      checker.getTypeAtLocation(parent.right),
      checker.getTypeAtLocation(parent),
    );
  }

  // An inferred result can be used later where undefined is not accepted.
  if (!(ts.isReturnStatement(parent) || ts.isArrowFunction(parent))) {
    return false;
  }
  const expected = checker.getContextualType(result);
  return !!expected && checker.isTypeAssignableTo(checker.getUndefinedType(), expected);
}

// The type of x inside x! can hide narrowing to null after a write or a guard,
// e.g. if (x != null) return; x!.trim().
function hasPriorWriteOrGuard(context: Rule.RuleContext, receiver: TSESTree.Expression): boolean {
  // A check or assignment to obj.x is recorded as a read of obj.
  while (receiver.type === 'MemberExpression') {
    receiver = receiver.object;
  }
  if (receiver.type === 'ThisExpression') {
    // ESLint does not record this as a variable reference.
    const source = context.sourceCode;
    const scope = source.getScope(receiver).variableScope;
    const start = receiver.range[0];
    return source.getTokens(scope.block).some(token => {
      if (token.value !== 'this' || token.range[0] >= start) {
        return false;
      }
      const node = source.getNodeByRangeIndex(token.range[0]) as TSESTree.Node | null;
      return (
        node?.type === 'ThisExpression' &&
        !!findFirstMatchingLocalAncestor(node, ancestor => isGuardOrWrite(context, ancestor, node))
      );
    });
  }
  if (receiver.type !== 'Identifier') {
    return false;
  }
  const variable = getVariableFromName(context, receiver.name, receiver);
  return !!variable?.references.some(reference => {
    const id = reference.identifier as TSESTree.Identifier;
    if (reference.init || id.range[0] >= receiver.range[0]) {
      return false;
    }
    return (
      reference.isWrite() ||
      !!findFirstMatchingLocalAncestor(id, ancestor => isGuardOrWrite(context, ancestor, id))
    );
  });
}

function isGuardOrWrite(
  context: Rule.RuleContext,
  ancestor: TSESTree.Node,
  id: TSESTree.Identifier | TSESTree.ThisExpression,
): boolean {
  const containsReference = (node: TSESTree.Node | null | undefined) =>
    !!node && node.range[0] <= id.range[0] && id.range[1] <= node.range[1];
  switch (ancestor.type) {
    case 'CallExpression': {
      const services = context.sourceCode.parserServices;
      if (!isRequiredParserServices(services)) {
        return false;
      }
      const checker = services.program.getTypeChecker();
      const signature = checker.getResolvedSignature(services.esTreeNodeToTSNodeMap.get(ancestor));
      const predicate = signature && checker.getTypePredicateOfSignature(signature);
      return (
        predicate?.kind === ts.TypePredicateKind.AssertsIdentifier &&
        containsReference(ancestor.arguments[predicate.parameterIndex])
      );
    }
    case 'IfStatement':
    case 'ConditionalExpression':
    case 'WhileStatement':
    case 'DoWhileStatement':
    case 'ForStatement':
    case 'SwitchCase':
      return containsReference(ancestor.test);
    case 'SwitchStatement':
      return containsReference(ancestor.discriminant);
    case 'LogicalExpression':
    case 'AssignmentExpression':
      return containsReference(ancestor.left);
    case 'BinaryExpression':
      // A comparison can be stored and used as a guard later.
      return ['==', '===', '!=', '!=='].includes(ancestor.operator);
    default:
      return false;
  }
}
