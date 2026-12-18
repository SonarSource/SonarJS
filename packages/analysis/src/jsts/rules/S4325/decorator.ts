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
// https://sonarsource.github.io/rspec/#/rspec/S4325/javascript

import type { Rule } from 'eslint';
import type estree from 'estree';
import type { TSESTree } from '@typescript-eslint/utils';
import ts from 'typescript';
import { isStrictCompilerOptionEnabled } from 'ts-api-utils';
import { generateMeta } from '../helpers/generate-meta.js';
import { getTypeFromTreeNode, isAny, isNullOrUndefinedType } from '../helpers/type.js';
import { interceptReport } from '../helpers/decorators/interceptor.js';
import {
  isRequiredParserServices,
  type RequiredParserServices,
} from '../helpers/parser-services.js';
import * as meta from './generated-meta.js';

/**
 * Decorates the typescript-eslint/no-unnecessary-type-assertion rule to suppress
 * false positives where type assertions genuinely narrow types.
 *
 * The upstream rule compares types using reference equality. When a type assertion
 * targets the return of a generic function (e.g., `foo() as HTMLElement`), TypeScript
 * infers the generic parameter from the assertion itself, making both types identical
 * objects. The rule then incorrectly considers the assertion unnecessary.
 */
export function decorate(rule: Rule.RuleModule): Rule.RuleModule {
  return interceptReport(
    {
      ...rule,
      meta: generateMeta(meta, rule.meta),
    },
    (context, reportDescriptor) => {
      if (!('node' in reportDescriptor)) {
        context.report(reportDescriptor);
        return;
      }

      const services = context.sourceCode.parserServices;
      if (!isRequiredParserServices(services)) {
        context.report(reportDescriptor);
        return;
      }

      const node = reportDescriptor.node as TSESTree.Node;

      if (
        (node.type === 'TSAsExpression' || node.type === 'TSTypeAssertion') &&
        shouldSuppressTypeAssertion(node, services)
      ) {
        return;
      }

      if (node.type === 'TSNonNullExpression' && shouldSuppressNonNullAssertion(node, services)) {
        return;
      }

      context.report(reportDescriptor);
    },
  );
}

/**
 * Suppresses false positives for type assertions on call expressions with generic
 * return types. When the callee's declared return type is a type parameter or differs
 * structurally from the assertion target, the assertion genuinely narrows.
 */
function shouldSuppressTypeAssertion(
  node: TSESTree.TSAsExpression | TSESTree.TSTypeAssertion,
  services: RequiredParserServices,
): boolean {
  const expression = node.expression as estree.Node;
  const tsExpression = node.expression;

  // Get the assertion's target type from the type annotation
  const assertionTargetType = getTypeFromTreeNode(node as unknown as estree.Node, services);

  // Suppress if the assertion target is `any` or `unknown` and the source is a different type.
  // Casting a non-any/unknown value to any/unknown genuinely changes type behavior.
  // But casting `any` to `any` is truly redundant and should still be flagged.
  if (
    assertionTargetType.flags & ts.TypeFlags.Any ||
    assertionTargetType.flags & ts.TypeFlags.Unknown
  ) {
    const expressionType = getTypeFromTreeNode(expression, services);
    if (!(expressionType.flags & assertionTargetType.flags)) {
      return true;
    }
  }

  // For call expressions, check the callee's declared return type
  if (tsExpression.type === 'CallExpression') {
    return isCalleeGeneric(tsExpression, services);
  }

  // For non-null assertions wrapping a generic call (e.g., `querySelector()! as T`),
  // the `as T` drives generic type inference just as a direct call would.
  if (
    tsExpression.type === 'TSNonNullExpression' &&
    tsExpression.expression.type === 'CallExpression'
  ) {
    return isNonNullWrappedGenericCall(tsExpression.expression, node, services);
  }

  return false;
}

/**
 * Checks whether a call expression invokes a generic function/method.
 * When the callee has type parameters, TypeScript infers the generic from
 * the assertion context, causing the upstream rule's reference-equality check
 * to see both types as the same object.
 *
 * Uses the signature's declaration to check for type parameters, since
 * getResolvedSignature() returns an instantiated signature where
 * getTypeParameters() may return undefined.
 */
function isCalleeGeneric(callExpression: TSESTree.Node, services: RequiredParserServices): boolean {
  const checker = services.program.getTypeChecker();
  const tsNode = services.esTreeNodeToTSNodeMap.get(callExpression);
  if (!ts.isCallExpression(tsNode)) {
    return false;
  }

  const signature = checker.getResolvedSignature(tsNode);
  if (!signature) {
    return false;
  }

  // Check the resolved signature's type parameters first
  const typeParameters = signature.getTypeParameters();
  if ((typeParameters?.length ?? 0) > 0) {
    return true;
  }

  // Fallback: check the declaration's type parameters directly.
  // getResolvedSignature() returns an instantiated signature where type parameters
  // have been substituted, so getTypeParameters() may return undefined.
  // The declaration still retains the original type parameter list.
  const declaration = signature.getDeclaration();
  if ((declaration?.typeParameters?.length ?? 0) > 0) {
    return true;
  }

  return false;
}

/**
 * Returns true when a call expression invokes a generic function and is wrapped
 * in a non-null assertion that is itself wrapped in a type assertion (the pattern
 * `genericCall()! as T`).  Extracted as a shared predicate so both
 * `shouldSuppressTypeAssertion` and `shouldSuppressNonNullAssertion` describe
 * the pattern in one place.
 *
 * @param callNode - the inner CallExpression
 * @param parent   - the parent of the TSNonNullExpression (i.e. the type assertion node)
 */
function isNonNullWrappedGenericCall(
  callNode: TSESTree.CallExpression,
  parent: TSESTree.Node | undefined,
  services: RequiredParserServices,
): boolean {
  return (
    (parent?.type === 'TSAsExpression' || parent?.type === 'TSTypeAssertion') &&
    isCalleeGeneric(callNode, services)
  );
}

function shouldSuppressNonNullAssertion(
  node: TSESTree.TSNonNullExpression,
  services: RequiredParserServices,
): boolean {
  // Suppress `!` when it is part of `genericCall()! as T`:
  // the `as T` drives generic type inference, so even if `!` appears redundant
  // in isolation, it is inseparable from the assertion that drives inference.
  if (
    node.expression.type === 'CallExpression' &&
    isNonNullWrappedGenericCall(node.expression, node.parent, services)
  ) {
    return true;
  }

  const compilerOptions = services.program.getCompilerOptions();
  if (!isStrictCompilerOptionEnabled(compilerOptions, 'strictNullChecks')) {
    return false;
  }

  const checker = services.program.getTypeChecker();
  const operand = services.esTreeNodeToTSNodeMap.get(node.expression);
  const type = checker.getTypeAtLocation(operand);
  // For evolving `any` variables, TypeScript already removes null and
  // undefined from the operand type inside `x!`.
  if (ts.isIdentifier(operand) && !isAny(type) && isEvolvingAnyVariable(operand, checker)) {
    return true;
  }

  // Generic types such as T and T[K] can be nullable without being unions.
  return !checker.isTypeAssignableTo(type, checker.getNonNullableType(type));
}

function isEvolvingAnyVariable(operand: ts.Identifier, checker: ts.TypeChecker): boolean {
  const declaration = checker.getSymbolAtLocation(operand)?.valueDeclaration;
  if (!declaration || !ts.isVariableDeclaration(declaration) || declaration.type) {
    return false;
  }
  const { initializer } = declaration;
  return (
    isAny(checker.getTypeAtLocation(declaration)) &&
    (!initializer || !!isNullOrUndefinedType(checker.getTypeAtLocation(initializer)))
  );
}
