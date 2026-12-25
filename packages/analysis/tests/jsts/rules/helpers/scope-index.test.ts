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
import { Linter, type Rule, type Scope } from 'eslint';
import type estree from 'estree';
import { describe, it } from 'node:test';
import { expect } from 'expect';
import {
  getReferenceInScope,
  getVariableDeclaredBy,
} from '../../../../src/jsts/rules/helpers/scope-index.js';

type Lookup = { node: estree.Identifier; scope: Scope.Scope };

function collectIdentifiers(code: string): Lookup[] {
  const lookups: Lookup[] = [];
  const collect: Rule.RuleModule = {
    create(context) {
      return {
        Identifier(node) {
          lookups.push({ node, scope: context.sourceCode.getScope(node) });
        },
      };
    },
  };
  const messages = new Linter().verify(code, {
    plugins: { test: { rules: { collect } } },
    rules: { 'test/collect': 'error' },
  });
  expect(messages).toEqual([]);
  return lookups;
}

describe('scope index', () => {
  it('should find the same references and variables as a linear search', () => {
    const lookups = collectIdentifiers(`
      let declared;
      var twice = 1;
      var twice = 2;
      function f(param, { a, b: [c] }) {
        declared = param.property + unknown;
        for (const item of c) { twice += item; }
        try { a(); } catch (error) { f(error); }
      }
    `);
    let references = 0;
    let variables = 0;
    for (const { node, scope } of lookups) {
      for (let current: Scope.Scope | null = scope; current; current = current.upper) {
        const reference = current.references.find(r => r.identifier === node);
        const variable = current.variables.find(v => v.defs.some(def => def.name === node));
        expect(getReferenceInScope(current, node)).toBe(reference);
        expect(getVariableDeclaredBy(current, node)).toBe(variable);
        references += reference ? 1 : 0;
        variables += variable ? 1 : 0;
      }
    }
    expect(references).toBeGreaterThan(0);
    expect(variables).toBeGreaterThan(0);
  });
});
