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
const MAX_TYPE_COMPARISONS = 64;

// TypeScript parses these directives but omits them from the public SourceFile type.
type SourceFileWithDirectives = ts.SourceFile & {
  checkJsDirective?: ts.CheckJsDirective;
  commentDirectives?: { range: ts.TextRange }[];
};

export const rule: Rule.RuleModule = {
  meta: generateMeta(meta, { hasSuggestions: true }),
  create(context: Rule.RuleContext) {
    const services = context.sourceCode.parserServices;
    if (!isRequiredParserServices(services)) {
      return {};
    }

    const program: ts.Program = services.program;
    const checker = program.getTypeChecker();
    let suppressedLines: Set<number> | undefined;
    let noOverlapDiagnostics: ts.Diagnostic[] | undefined;

    function compilerAllowsComparison(node: estree.BinaryExpression) {
      const expression = services.esTreeNodeToTSNodeMap.get(node as TSESTree.BinaryExpression);
      const file = expression.getSourceFile() as SourceFileWithDirectives;
      const options = program.getCompilerOptions();
      const checked =
        file.checkJsDirective?.enabled ??
        (!(file.flags & ts.NodeFlags.JavaScriptFile) || options.checkJs);
      if (options.noCheck || !checked) {
        return undefined;
      }

      const start = expression.getStart();
      if (file.commentDirectives) {
        suppressedLines ??= getSuppressedLines(file);
        if (suppressedLines.has(file.getLineAndCharacterOfPosition(start).line)) {
          return undefined;
        }
      }

      // TypeScript does not expose its comparability check. Ask for diagnostics only
      // once per file, then match TS2367 to this exact comparison.
      noOverlapDiagnostics ??= program
        .getSemanticDiagnostics(file)
        .filter(diagnostic => diagnostic.code === NO_OVERLAP_DIAGNOSTIC);
      return !noOverlapDiagnostics.some(
        diagnostic => diagnostic.start === start && diagnostic.length === expression.end - start,
      );
    }

    function isComparableTo(node: estree.BinaryExpression) {
      const lhsType = checker.getBaseTypeOfLiteralType(getTypeFromTreeNode(node.left, services));
      const rhsType = checker.getBaseTypeOfLiteralType(getTypeFromTreeNode(node.right, services));

      if (
        isIndeterminateType(lhsType) ||
        isIndeterminateType(rhsType) ||
        overlaps(checker, lhsType, rhsType)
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
      return compilerAllowsComparison(node) ?? uncheckedTypesOverlap(checker, left, right);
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

function overlaps(checker: ts.TypeChecker, left: ts.Type, right: ts.Type) {
  function hasAssignableMember(source: ts.Type, target: ts.Type) {
    return getUnionTypes(source).some(member => checker.isTypeAssignableTo(member, target));
  }

  return hasAssignableMember(left, right) || hasAssignableMember(right, left);
}

function uncheckedTypesOverlap(
  checker: ts.TypeChecker,
  leftMembers: ts.Type[],
  rightMembers: ts.Type[],
) {
  const active: { left: ts.Type; right: ts.Type }[] = [];
  let comparisons = 0;

  function nestedTypesOverlap(a: ts.Type, b: ts.Type): boolean {
    return overlaps(checker, a, b) || anyMembersOverlap(getUnionTypes(a), getUnionTypes(b));
  }

  function anyMembersOverlap(a: ts.Type[], b: ts.Type[]) {
    return a.some(left => b.some(right => membersOverlap(left, right)));
  }

  function membersOverlap(left: ts.Type, right: ts.Type): boolean {
    // A cycle is a possible match only along the current path. Recheck the pair
    // in other union branches, where a different property can rule out overlap.
    if (active.some(pair => pair.left === left && pair.right === right)) {
      return true;
    }
    // Recursive generics can produce a new pair at every step.
    if (comparisons >= MAX_TYPE_COMPARISONS) {
      return true;
    }
    comparisons++;
    active.push({ left, right });
    const result = compareMembers(left, right);
    active.pop();
    return result;
  }

  function compareMembers(left: ts.Type, right: ts.Type): boolean {
    if (isIndeterminateType(left) || isIndeterminateType(right)) {
      const a = isIndeterminateType(left) ? checker.getBaseConstraintOfType(left) : left;
      const b = isIndeterminateType(right) ? checker.getBaseConstraintOfType(right) : right;
      return !a || !b || nestedTypesOverlap(a, b);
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
        leftArgs.every((type, index) => nestedTypesOverlap(type, rightArgs[index]))
      );
    }

    const leftCalls = left.getCallSignatures();
    const rightCalls = right.getCallSignatures();
    if (leftCalls.length === 1 && rightCalls.length === 1) {
      const a = leftCalls[0].getReturnType();
      const b = rightCalls[0].getReturnType();
      const bothObjects = Boolean(isObjectType(a) && isObjectType(b));
      return (a.isUnion() || b.isUnion() || bothObjects) && nestedTypesOverlap(a, b);
    }

    const properties = left.getProperties();
    return (
      properties.length > 0 &&
      properties.length === right.getProperties().length &&
      properties.every(property => {
        const other = right.getProperty(property.name);
        return (
          other &&
          nestedTypesOverlap(checker.getTypeOfSymbol(property), checker.getTypeOfSymbol(other))
        );
      })
    );
  }

  return anyMembersOverlap(leftMembers, rightMembers);
}

// TypeScript skips blank lines and single-line comments when it applies
// an @ts-ignore or @ts-expect-error directive to the next line of code.
function getSuppressedLines(file: SourceFileWithDirectives) {
  const starts = file.getLineStarts();
  const suppressed = new Set<number>();
  for (const { range } of file.commentDirectives ?? []) {
    let line = file.getLineAndCharacterOfPosition(range.end).line + 1;
    while (line < starts.length) {
      const text = file.text.slice(starts[line], starts[line + 1]).trim();
      if (text && !text.startsWith('//')) {
        suppressed.add(line);
        break;
      }
      line++;
    }
  }
  return suppressed;
}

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
