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
import type ts from 'typescript';
import { rules } from '../external/typescript-eslint/index.js';
import * as meta from './generated-meta.js';

const noDeprecated = rules['no-deprecated'];

export const rule: Rule.RuleModule = {
  meta: generateMeta(meta, {
    messages: {
      ...noDeprecated.meta?.messages,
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
      return noDeprecated.create(context);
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
