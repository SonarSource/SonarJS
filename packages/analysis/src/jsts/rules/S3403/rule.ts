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
import { generateMeta } from '../helpers/generate-meta.js';
import { getTypeFromTreeNode, getUnionTypes, isObjectType } from '../helpers/type.js';
import { isRequiredParserServices } from '../helpers/parser-services.js';
import { report, toSecondaryLocation } from '../helpers/location.js';
import { isNullLiteral, isUndefined } from '../helpers/ast.js';
import * as meta from './generated-meta.js';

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
      const file = expression.getSourceFile();
      const options = program.getCompilerOptions();
      // An unchecked file has no TS2367 diagnostics, even for disjoint types.
      if (options.noCheck || (file.flags & ts.NodeFlags.JavaScriptFile && !options.checkJs)) {
        return false;
      }

      // TypeScript does not expose its comparability check. Ask for diagnostics only
      // once per file, then match TS2367 to this exact comparison.
      noOverlapDiagnostics ??= program
        .getSemanticDiagnostics(file)
        .filter(diagnostic => diagnostic.code === 2367);
      const start = expression.getStart();
      return !noOverlapDiagnostics.some(
        diagnostic => diagnostic.start === start && diagnostic.length === expression.end - start,
      );
    }

    function isComparableTo(node: estree.BinaryExpression) {
      const lhsType = checker.getBaseTypeOfLiteralType(getTypeFromTreeNode(node.left, services));
      const rhsType = checker.getBaseTypeOfLiteralType(getTypeFromTreeNode(node.right, services));

      // If either type is indeterminate (unknown, type parameter, or indexed access),
      // we cannot know at compile time if the comparison will always fail
      if (isIndeterminateType(lhsType) || isIndeterminateType(rhsType)) {
        return true;
      }

      // Unions can overlap even when neither is assignable to the other.
      const left = getUnionTypes(lhsType);
      const right = getUnionTypes(rhsType);
      if (
        left.some(member => checker.isTypeAssignableTo(member, rhsType)) ||
        right.some(member => checker.isTypeAssignableTo(member, lhsType))
      ) {
        return true;
      }

      const needsCompilerCheck =
        left.some(isIndeterminateType) ||
        right.some(isIndeterminateType) ||
        (left.some(isObjectType) && right.some(isObjectType));
      return needsCompilerCheck && compilerAllowsComparison(node);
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
