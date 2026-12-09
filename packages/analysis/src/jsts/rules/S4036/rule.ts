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
// https://sonarsource.github.io/rspec/#/rspec/S4036/javascript

import type { Rule } from 'eslint';
import type estree from 'estree';
import { generateMeta } from '../helpers/generate-meta.js';
import { getFullyQualifiedName } from '../helpers/module.js';
import { getValueOfExpression, isStringLiteral } from '../helpers/ast.js';
import * as meta from './generated-meta.js';

const SENSITIVE_METHODS = ['exec', 'execSync', 'spawn', 'spawnSync', 'execFile', 'execFileSync'];
const REQUIRED_PATH_PREFIXES = ['./', '.\\', '..', '..\\', '/', '\\', 'C:\\'];

export const rule: Rule.RuleModule = {
  meta: generateMeta(meta, {
    messages: {
      issue: 'Make sure the "PATH" variable only contains fixed, unwriteable directories.',
    },
  }),
  create(context: Rule.RuleContext) {
    return {
      CallExpression: (node: estree.CallExpression) => {
        const fqn = getFullyQualifiedName(context, node);
        if (
          SENSITIVE_METHODS.some(method => fqn === `child_process.${method}`) &&
          !hasLiteralPathOverride(context, node, fqn)
        ) {
          const sensitiveArg = findSensitiveArgument(
            context,
            node.arguments as estree.Expression[],
          );
          if (sensitiveArg !== null) {
            context.report({
              messageId: 'issue',
              node: sensitiveArg,
            });
          }
        }
      },
    };
  },
};

function findSensitiveArgument(context: Rule.RuleContext, functionArgs: estree.Expression[]) {
  if (functionArgs.length === 0) {
    return null;
  }
  const pathArg = functionArgs[0]; // we know this for the SENSITIVE_METHODS
  const literalInExpression: estree.Literal | undefined = getValueOfExpression(
    context,
    pathArg,
    'Literal',
  );
  let stringLiteral: estree.Literal & { value: string };
  if (literalInExpression !== undefined && isStringLiteral(literalInExpression)) {
    stringLiteral = literalInExpression;
  } else {
    return null;
  }
  const startsWithRequiredPrefix = REQUIRED_PATH_PREFIXES.some(prefix =>
    stringLiteral.value.startsWith(prefix),
  );
  return startsWithRequiredPrefix ? null : pathArg;
}

function hasLiteralPathOverride(
  context: Rule.RuleContext,
  node: estree.CallExpression,
  fqn: string | null,
) {
  const secondArgument = node.arguments[1];
  const optionsOrCallbackTypes = [
    'ObjectExpression',
    'FunctionExpression',
    'ArrowFunctionExpression',
    'FunctionDeclaration',
  ] as const;
  const hasOptionsOrCallback = optionsOrCallbackTypes.some(
    type => getValueOfExpression(context, secondArgument, type) !== undefined,
  );
  const options =
    fqn === 'child_process.exec' || fqn === 'child_process.execSync' || hasOptionsOrCallback
      ? secondArgument
      : (node.arguments[2] ?? secondArgument);
  const env = getExplicitPropertyValue(options, 'env');
  const path = getExplicitPropertyValue(env, 'PATH');
  return path !== undefined && isStringLiteral(path);
}

function getExplicitPropertyValue(node: estree.Node | undefined, name: string) {
  if (node?.type !== 'ObjectExpression') {
    return undefined;
  }
  // Later spreads and dynamic keys can replace an earlier property.
  for (const property of node.properties.slice().reverse()) {
    if (property.type === 'SpreadElement') {
      return undefined;
    }
    const propertyName = getStaticPropertyName(property);
    if (propertyName === undefined) {
      return undefined;
    }
    if (propertyName === name) {
      return property.kind === 'init' && !property.method ? property.value : undefined;
    }
  }
  return undefined;
}

function getStaticPropertyName(property: estree.Property) {
  if (isStringLiteral(property.key)) {
    return property.key.value;
  }
  if (!property.computed && property.key.type === 'Identifier') {
    return property.key.name;
  }
  return undefined;
}
