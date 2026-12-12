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
// https://sonarsource.github.io/rspec/#/rspec/S6426/javascript

import type { Rule } from 'eslint';
import type estree from 'estree';
import { generateMeta } from '../helpers/generate-meta.js';
import { getVariableFromScope, isIdentifier, isMethodCall } from '../helpers/ast.js';
import { getTestDeclarationLookup } from '../helpers/testing/test-frameworks.js';
import { getFullyQualifiedName } from '../helpers/module.js';
import { getRuleTesterCaseModifiers } from '../helpers/testing/rule-tester.js';
import * as Playwright from '../helpers/testing/playwright.js';
import * as meta from './generated-meta.js';

const exclusiveTestFunctionNames = ['context', 'describe', 'it', 'specify', 'test'];

export const rule: Rule.RuleModule = {
  meta: generateMeta(meta, {
    hasSuggestions: true,
    messages: {
      issue: 'Remove ".only()" from your test case.',
      quickfix: 'Remove ."only()".',
      ruleTesterFocus: 'Remove the focus from this RuleTester case.',
    },
  }),
  create(context: Rule.RuleContext) {
    const findTestDeclaration = getTestDeclarationLookup(context);
    const reported = new WeakSet<estree.Node>();
    return {
      CallExpression: (node: estree.CallExpression) => {
        for (const { node: focus } of getRuleTesterCaseModifiers(context, node, 'only')) {
          if (!reported.has(focus)) {
            context.report({ messageId: 'ruleTesterFocus', node: focus });
            reported.add(focus);
          }
        }
        if (isMethodCall(node)) {
          const { property, object } = node.callee;
          if (
            isIdentifier(property, 'only') &&
            (isExclusiveTestFunction(object) ||
              isMochaTddSuite(context, object) ||
              findTestDeclaration?.(node)?.modifier === 'only')
          ) {
            context.report({
              messageId: 'issue',
              node: property,
              suggest: [
                {
                  fix: (fixer: Rule.RuleFixer) => {
                    const fixes = [fixer.remove(property)];
                    const dotBeforeOnly = context.sourceCode.getTokenBefore(property);
                    if (dotBeforeOnly != null) {
                      fixes.push(fixer.remove(dotBeforeOnly));
                    }
                    return fixes;
                  },
                  messageId: 'quickfix',
                },
              ],
            });
          }
        }
      },
    };
  },
};

function isExclusiveTestFunction(node: estree.Node | undefined): boolean {
  return isIdentifier(node, ...exclusiveTestFunctionNames) || Playwright.isDescribe(node);
}

function isMochaTddSuite(context: Rule.RuleContext, node: estree.Node): boolean {
  if (getFullyQualifiedName(context, node) === 'mocha.suite') {
    return true;
  }
  return (
    isIdentifier(node, 'suite') &&
    !getVariableFromScope(context.sourceCode.getScope(node), node.name)?.defs.length
  );
}
