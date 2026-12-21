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
  type RequiredParserServices,
  getTypeScriptDiagnosticLocation,
} from '../helpers/parser-services.js';
import type ts from 'typescript';
import { getAliasedSymbol } from '../helpers/call-to-declaration.js';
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
          if (isDeprecatedReference(node as TSESTree.Identifier, services)) {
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

function isDeprecatedReference(node: TSESTree.Identifier, services: RequiredParserServices) {
  const parent = node.parent;
  if (
    parent.type === 'ImportSpecifier' ||
    parent.type === 'ExportSpecifier' ||
    parent.type === 'ImportDefaultSpecifier' ||
    parent.type === 'ImportNamespaceSpecifier'
  ) {
    return false;
  }
  const identifier = services.esTreeNodeToTSNodeMap.get(node);
  const checker = services.program.getTypeChecker();
  const symbol = services.getSymbolAtLocation(node);
  if (!symbol || symbol.declarations?.includes(identifier.parent as ts.Declaration)) {
    return false;
  }
  const reference =
    parent.type === 'MemberExpression' && parent.property === node && !parent.computed
      ? parent
      : node;
  const call = reference.parent;
  if (
    (call.type === 'CallExpression' || call.type === 'NewExpression') &&
    call.callee === reference &&
    services.getResolvedSignature(call)?.getJsDocTags().some(isDeprecated)
  ) {
    return true;
  }

  const target = getAliasedSymbol(symbol, checker);
  if (!target?.getJsDocTags(checker).some(isDeprecated)) {
    return false;
  }
  const declarations = target.declarations;
  if (declarations?.length === 1) {
    return true;
  }
  // A callback exposes only the overload signatures, not the implementation.
  const isCallback = call.type === 'CallExpression' && call.arguments.includes(reference);
  const signatures = services.getTypeAtLocation(node).getCallSignatures();
  return (
    signatures.length > 0 &&
    (isCallback || signatures.length === declarations?.length) &&
    signatures.every(signature => signature.getJsDocTags().some(isDeprecated))
  );
}

function isDeprecated(tag: ts.JSDocTagInfo) {
  return tag.name === 'deprecated';
}
