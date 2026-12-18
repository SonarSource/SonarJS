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
// https://sonarsource.github.io/rspec/#/rspec/S3403/javascript

import type { Rule } from 'eslint';
import type { TSESTree } from '@typescript-eslint/utils';
import type estree from 'estree';
import ts from 'typescript';
import { isTypeReference } from 'ts-api-utils';
import { generateMeta } from '../helpers/generate-meta.js';
import { getTypeFromTreeNode, getUnionTypes, isObjectType } from '../helpers/type.js';
import { isRequiredParserServices } from '../helpers/parser-services.js';
import { report, toSecondaryLocation } from '../helpers/location.js';
import { isNullLiteral, isUndefined } from '../helpers/ast.js';
import * as meta from './generated-meta.js';

const NO_OVERLAP_DIAGNOSTIC = 2367;

export const rule: Rule.RuleModule = {
  meta: generateMeta(meta, { hasSuggestions: true }),
  create(context: Rule.RuleContext) {
    const services = context.sourceCode.parserServices;
    if (!isRequiredParserServices(services)) {
      return {};
    }

    const program: ts.Program = services.program;
    const checker = program.getTypeChecker();
    let noOverlapDiagnostics: ts.Diagnostic[] | undefined;

    function compilerAllowsComparison(node: estree.BinaryExpression) {
      const expression = services.esTreeNodeToTSNodeMap.get(node as TSESTree.BinaryExpression);
      // Use the directive parsed by TypeScript, including @ts-check and @ts-nocheck.
      const file = expression.getSourceFile() as ts.SourceFile & {
        checkJsDirective?: ts.CheckJsDirective;
      };
      const options = program.getCompilerOptions();
      const checked =
        file.checkJsDirective?.enabled ??
        (!(file.flags & ts.NodeFlags.JavaScriptFile) || options.checkJs);
      if (options.noCheck || !checked) {
        return undefined;
      }

      // TypeScript does not expose its comparability check. Ask for diagnostics only
      // once per file, then match TS2367 to this exact comparison.
      noOverlapDiagnostics ??= program
        .getSemanticDiagnostics(file)
        .filter(diagnostic => diagnostic.code === NO_OVERLAP_DIAGNOSTIC);
      const start = expression.getStart();
      return !noOverlapDiagnostics.some(
        diagnostic => diagnostic.start === start && diagnostic.length === expression.end - start,
      );
    }

    function hasAssignableMember(source: ts.Type, target: ts.Type) {
      return getUnionTypes(source).some(member => checker.isTypeAssignableTo(member, target));
    }

    function overlaps(left: ts.Type, right: ts.Type) {
      return hasAssignableMember(left, right) || hasAssignableMember(right, left);
    }

    // Unchecked files still expose generic constraints and inferred types.
    function uncheckedMembersOverlap(left: ts.Type, right: ts.Type) {
      if (isIndeterminateType(left) || isIndeterminateType(right)) {
        const a = isIndeterminateType(left) ? checker.getBaseConstraintOfType(left) : left;
        const b = isIndeterminateType(right) ? checker.getBaseConstraintOfType(right) : right;
        return !a || !b || overlaps(a, b);
      }
      if (!isObjectType(left) || !isObjectType(right)) {
        return false;
      }
      if (isTypeReference(left) && isTypeReference(right) && left.target === right.target) {
        const leftArgs = checker.getTypeArguments(left);
        const rightArgs = checker.getTypeArguments(right);
        return (
          leftArgs.length > 0 &&
          leftArgs.length === rightArgs.length &&
          leftArgs.every((type, index) => overlaps(type, rightArgs[index]))
        );
      }

      const leftCalls = left.getCallSignatures();
      const rightCalls = right.getCallSignatures();
      if (leftCalls.length === 1 && rightCalls.length === 1) {
        const a = leftCalls[0].getReturnType();
        const b = rightCalls[0].getReturnType();
        return (a.isUnion() || b.isUnion()) && overlaps(a, b);
      }

      const properties = left.getProperties();
      return (
        properties.length > 0 &&
        properties.length === right.getProperties().length &&
        properties.every(property => {
          const other = right.getProperty(property.name);
          return (
            other && overlaps(checker.getTypeOfSymbol(property), checker.getTypeOfSymbol(other))
          );
        })
      );
    }

    function isComparableTo(node: estree.BinaryExpression) {
      const lhsType = checker.getBaseTypeOfLiteralType(getTypeFromTreeNode(node.left, services));
      const rhsType = checker.getBaseTypeOfLiteralType(getTypeFromTreeNode(node.right, services));

      if (
        isIndeterminateType(lhsType) ||
        isIndeterminateType(rhsType) ||
        overlaps(lhsType, rhsType)
      ) {
        return true;
      }

      const left = getUnionTypes(lhsType);
      const right = getUnionTypes(rhsType);
      const needsCompilerCheck =
        left.some(isIndeterminateType) ||
        right.some(isIndeterminateType) ||
        (left.some(isObjectType) && right.some(isObjectType));
      if (!needsCompilerCheck) {
        return false;
      }
      return (
        compilerAllowsComparison(node) ??
        left.some(a => right.some(b => uncheckedMembersOverlap(a, b)))
      );
    }

    return {
      BinaryExpression: (node: estree.BinaryExpression) => {
        const { left, operator, right } = node;
        if (
          ['===', '!=='].includes(operator) &&
          !isDefensiveIndexedNullishCheck(left, right) &&
          !isComparableTo(node)
        ) {
          const [actual, expected, outcome] =
            operator === '===' ? ['===', '==', 'false'] : ['!==', '!=', 'true'];
          const operatorToken = context.sourceCode
            .getTokensBetween(left, right)
            .find(token => token.type === 'Punctuator' && token.value === operator)!;
          report(
            context,
            {
              message: `Remove this "${actual}" check; it will always be ${outcome}. Did you mean to use "${expected}"?`,
              loc: operatorToken.loc,
              suggest: [
                {
                  desc: `Replace "${actual}" with "${expected}"`,
                  fix: fixer => fixer.replaceText(operatorToken, expected),
                },
              ],
            },
            [left, right].map(node => toSecondaryLocation(node)),
          );
        }
      },
    };
  },
};

function isDefensiveIndexedNullishCheck(left: estree.Node, right: estree.Node) {
  return (
    (isNullishLiteral(left) && isIndexedAccess(right)) ||
    (isNullishLiteral(right) && isIndexedAccess(left))
  );
}

function isNullishLiteral(node: estree.Node) {
  return (
    isNullLiteral(node) ||
    isUndefined(node) ||
    (node.type === 'UnaryExpression' && node.operator === 'void')
  );
}

function isIndexedAccess(node: estree.Node) {
  if (node.type === 'MemberExpression') {
    return node.computed;
  }
  return (
    node.type === 'ChainExpression' &&
    node.expression.type === 'MemberExpression' &&
    node.expression.computed
  );
}

/**
 * Checks if a type is indeterminate (its actual value cannot be determined at compile time).
 * - Unknown: can be compared with anything
 * - TypeParameter: generics like T
 * - IndexedAccess: like T[K]
 */
function isIndeterminateType(type: ts.Type): boolean {
  const indeterminateFlags =
    ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter | ts.TypeFlags.IndexedAccess;
  return (type.flags & indeterminateFlags) !== 0;
}
