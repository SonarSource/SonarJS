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
// https://sonarsource.github.io/rspec/#/rspec/S1874/javascript

import type { Rule } from 'eslint';
import { generateMeta } from '../helpers/generate-meta.js';
import {
  isRequiredParserServices,
  getTypeScriptDiagnosticLocation,
} from '../helpers/parser-services.js';
import ts from 'typescript';
import type { TSESTree } from '@typescript-eslint/utils';
import * as meta from './generated-meta.js';

export const rule: Rule.RuleModule = {
  meta: generateMeta(meta, {
    messages: {
      deprecation: '{{deprecation}}',
    },
  }),
  create(context: Rule.RuleContext) {
    const services = context.sourceCode.parserServices;
    if (!isRequiredParserServices(services)) {
      return {};
    }
    const checker = services.program.getTypeChecker();
    // Native typescript-eslint backends do not expose the classic checker's private API.
    if (
      !('getSuggestionDiagnostics' in checker) ||
      typeof checker.getSuggestionDiagnostics !== 'function'
    ) {
      return {
        Identifier(node) {
          const identifier = services.esTreeNodeToTSNodeMap.get(node as TSESTree.Identifier);
          if (identifier && isDeprecatedReference(identifier, checker)) {
            context.report({
              node,
              messageId: 'deprecation',
              data: { deprecation: `'${node.name}' is deprecated.` },
            });
          }
        },
      };
    }
    const getDiagnostics = checker.getSuggestionDiagnostics.bind(checker);
    return {
      Program: () => {
        const sourceFile = services.program.getSourceFile(context.filename);
        const diagnostics: ts.DiagnosticWithLocation[] = getDiagnostics(sourceFile);
        for (const diagnostic of diagnostics) {
          if (diagnostic.reportsDeprecated === true) {
            const sourceCode = context.sourceCode;
            const loc = getTypeScriptDiagnosticLocation(sourceCode, services, diagnostic);
            if (!loc) {
              continue;
            }
            context.report({
              loc,
              messageId: 'deprecation',
              data: {
                deprecation: diagnostic.messageText,
              },
            });
          }
        }
      },
    };
  },
};

function isDeprecatedReference(identifier: ts.Node, checker: ts.TypeChecker) {
  const symbol = checker.getSymbolAtLocation(identifier);
  if (!symbol || symbol.declarations?.some(declaration => declaration === identifier.parent)) {
    return false;
  }
  const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  const access = identifier.parent;
  const reference =
    ts.isPropertyAccessExpression(access) && access.name === identifier ? access : identifier;
  const parent = reference.parent;
  if (
    (ts.isCallExpression(parent) || ts.isNewExpression(parent)) &&
    parent.expression === reference
  ) {
    const signature = checker.getResolvedSignature(parent);
    if (signature?.getJsDocTags().some(tag => tag.name === 'deprecated')) {
      return true;
    }
  }
  // Symbol tags combine all overloads, including those that were not selected.
  return (
    (target.declarations?.length ?? 0) === 1 &&
    target.getJsDocTags(checker).some(tag => tag.name === 'deprecated')
  );
}
