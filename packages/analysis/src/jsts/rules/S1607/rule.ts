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
// https://sonarsource.github.io/rspec/#/rspec/S1607

import type { Rule } from 'eslint';
import type estree from 'estree';
import { generateMeta } from '../helpers/generate-meta.js';
import { getRuleTesterCaseModifiers } from '../helpers/testing/rule-tester.js';
import { getSkippedTestLookup } from '../helpers/testing/test-frameworks.js';
import * as meta from './generated-meta.js';

export const rule: Rule.RuleModule = {
  meta: generateMeta(meta, {
    messages: {
      removeOrExplainTest: 'Remove this unit test or explain why it is ignored.',
    },
  }),
  create(context) {
    const findSkippedTests = getSkippedTestLookup(context);
    const comments = context.sourceCode.getAllComments();
    const reported = new WeakSet<estree.Node>();
    return {
      CallExpression(node) {
        for (const { node: modifier, testCase } of getRuleTesterCaseModifiers(
          context,
          node,
          'skip',
        )) {
          if (
            !reported.has(modifier) &&
            !hasExplanationComment(comments, testCase) &&
            !hasExplanationComment(comments, modifier)
          ) {
            context.report({ node: modifier, messageId: 'removeOrExplainTest' });
            reported.add(modifier);
          }
        }
        const skip = findSkippedTests?.(node)?.find(
          ({ hasReason, commentTarget }) =>
            !hasReason && (!commentTarget || !hasExplanationComment(comments, commentTarget)),
        );
        if (skip) {
          context.report({ node: skip.node, messageId: 'removeOrExplainTest' });
        }
      },
    };
  },
};

function hasExplanationComment(comments: estree.Comment[], node: estree.Node): boolean {
  const nodeLine = node.loc!.start.line;
  return comments.some(
    comment =>
      Math.abs(comment.loc!.end.line - nodeLine) <= 1 && /\p{L}/u.test(comment.value.trim()),
  );
}
