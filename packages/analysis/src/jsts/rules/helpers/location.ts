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
import type estree from 'estree';
import type { AST, Rule } from 'eslint';
import type { TSESLint, TSESTree } from '@typescript-eslint/utils';

// ESLint requires both fields on AST nodes, but ESTree makes them optional.
// Read them directly because ESLint 8 lacks SourceCode.getRange and getLoc.
export function getNodeRange(node: estree.Node): AST.Range {
  if (!node.range) {
    throw new Error('Missing range on ' + node.type);
  }
  return node.range;
}

export function getNodeLocation(node: estree.Node): estree.SourceLocation {
  if (!node.loc) {
    throw new Error('Missing location on ' + node.type);
  }
  return node.loc;
}

export type LocationHolder = AST.Token | TSESTree.Node | estree.Node | { loc: AST.SourceLocation };

/**
 * An issue location for secondary locations in rules.
 *
 * Note: This is intentionally defined here (not imported from shared) to keep
 * the rules folder self-contained for the eslint-plugin build.
 *
 * @param line the issue starting line
 * @param column the issue starting column
 * @param endLine the issue ending line
 * @param endColumn the issue ending column
 * @param message the issue message
 */
export interface IssueLocation {
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
  message?: string;
}

export interface EncodedMessage {
  message: string;
  cost?: number;
  secondaryLocations: IssueLocation[];
}

export function encodeContents(
  message: string,
  secondaryLocations?: IssueLocation[],
  cost?: number,
) {
  return JSON.stringify({
    message,
    secondaryLocations,
    cost,
  });
}

/**
 * Encodes an ESLint descriptor message with secondary locations
 *
 * The encoding consists in stringifying a JavaScript object with
 * `JSON.stringify` that includes the ESLint's descriptor message
 * along with second location information: message and location.
 *
 * This encoded message is eventually decoded by the linter wrapper
 * on the condition that the rule definition of the flagged problem
 * defines the internal `sonar-runtime` parameter in its schema.
 *
 * @param reportDescriptor the ESLint report descriptor
 * @param secondaryLocations the secondary locations
 * @param cost the optional cost to fix
 * @returns the encoded message with secondary locations
 */
function toEncodedMessage(
  reportDescriptor: Rule.ReportDescriptor,
  secondaryLocations?: IssueLocation[],
  cost?: number,
): Rule.ReportDescriptor {
  if (!('message' in reportDescriptor)) {
    throw new Error(
      'Field "message" is mandatory in the report descriptor for sonar runtime encoding',
    );
  }
  reportDescriptor.data ??= {};

  const { message: _, ...rest } = reportDescriptor;
  return {
    ...rest,
    messageId: 'sonarRuntime',
    data: {
      sonarRuntimeData: encodeContents(
        expandMessage(reportDescriptor.message, reportDescriptor.data),
        secondaryLocations,
        cost,
      ),
      ...reportDescriptor.data,
    },
  };
}

export function toSecondaryLocation(startLoc: LocationHolder): IssueLocation;
export function toSecondaryLocation(startLoc: LocationHolder, message: string): IssueLocation;
export function toSecondaryLocation(
  startLoc: LocationHolder,
  endLoc: LocationHolder,
): IssueLocation;
export function toSecondaryLocation(
  startLoc: LocationHolder,
  endLoc: LocationHolder,
  message: string,
): IssueLocation;
export function toSecondaryLocation(
  startLoc: LocationHolder,
  endLoc: string | LocationHolder = startLoc,
  message?: string,
): IssueLocation {
  if (!startLoc.loc) {
    throw new Error('Invalid secondary location');
  }
  const endLocation = typeof endLoc !== 'string' && endLoc.loc ? endLoc.loc : startLoc.loc;
  return {
    message: typeof endLoc === 'string' ? endLoc : message,
    column: startLoc.loc.start.column,
    line: startLoc.loc.start.line,
    endColumn: endLocation.end.column,
    endLine: endLocation.end.line,
  };
}

/**
 * Wrapper for `context.report`, supporting secondary locations and cost.
 * Encode those extra information in the issue message when rule is executed
 * in Sonar* environment.
 */
export function report(
  context: Rule.RuleContext,
  reportDescriptor: Rule.ReportDescriptor,
  secondaryLocations: IssueLocation[] = [],
  cost?: number,
) {
  if (context.settings.sonarRuntime) {
    context.report(toEncodedMessage(reportDescriptor, secondaryLocations, cost));
  } else if ('message' in reportDescriptor && 'messageId' in reportDescriptor) {
    const { message: _, ...rest } = reportDescriptor;
    context.report(rest as Rule.ReportDescriptor);
  } else if ('message' in reportDescriptor && 'data' in reportDescriptor) {
    const { data, ...rest } = reportDescriptor;
    context.report({
      ...rest,
      message: expandMessage(rest.message, data),
    });
  } else {
    context.report(reportDescriptor);
  }
}

export function expandMessage(
  message: string,
  reportDescriptorData: Record<string, unknown> | undefined,
) {
  let expandedMessage = message;
  if (reportDescriptorData !== undefined) {
    for (const [key, value] of Object.entries(reportDescriptorData)) {
      expandedMessage = replaceAll(expandedMessage, `{{${key}}}`, (value as object).toString());
    }
  }

  return expandedMessage;
}

function replaceAll(target: string, search: string, replacement: string): string {
  return target.split(search).join(replacement);
}

/**
 * Returns a location of the "main" function token:
 * - function name for a function declaration, method or accessor
 * - "function" keyword for a function expression
 * - "=>" for an arrow function
 */
export function getMainFunctionTokenLocation<T = string>(
  fn: TSESTree.FunctionLike,
  parent: TSESTree.Node | undefined,
  context: TSESLint.RuleContext<string, T[]>,
) {
  let location: TSESTree.SourceLocation | null | undefined;

  if (fn.type === 'FunctionDeclaration') {
    // `fn.id` can be null when it is `export default function` (despite of the @types/TSESTree definition)
    if (fn.id) {
      location = fn.id.loc;
    } else {
      const token = getTokenByValue(fn, 'function', context);
      location = token?.loc;
    }
  } else if (fn.type === 'FunctionExpression') {
    if (parent && (parent.type === 'MethodDefinition' || parent.type === 'Property')) {
      location = parent.key.loc;
    } else {
      const token = getTokenByValue(fn, 'function', context);
      location = token?.loc;
    }
  } else if (fn.type === 'ArrowFunctionExpression') {
    const token = context.sourceCode
      .getTokensBefore(fn.body)
      .reverse()
      .find(token => token.value === '=>');

    location = token?.loc;
  }

  return location!;
}

function getTokenByValue<T = string>(
  node: TSESTree.Node,
  value: string,
  context: TSESLint.RuleContext<string, T[]>,
) {
  return context.sourceCode.getTokens(node).find(token => token.value === value);
}

export function getFirstTokenAfter<T = string>(
  node: TSESTree.Node,
  context: TSESLint.RuleContext<string, T[]>,
): TSESLint.AST.Token | null {
  return context.sourceCode.getTokenAfter(node);
}

export function getFirstToken<T = string>(
  node: TSESTree.Node,
  context: TSESLint.RuleContext<string, T[]>,
): TSESLint.AST.Token {
  return context.sourceCode.getTokens(node)[0];
}
