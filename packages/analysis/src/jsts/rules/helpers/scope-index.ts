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
import type { Scope } from 'eslint';
import type estree from 'estree';

type ScopeIndex = {
  references: Map<unknown, Scope.Reference>;
  variables: Map<unknown, Scope.Variable>;
};

const SCOPE_INDEX_CACHE = new WeakMap<Scope.Scope, ScopeIndex>();

/**
 * Returns the reference whose identifier is the given node, if the scope contains it.
 */
export function getReferenceInScope(scope: Scope.Scope, node: estree.Identifier) {
  return getScopeIndex(scope).references.get(node);
}

/**
 * Returns the variable of the scope that has the given node as the name of one of its definitions.
 */
export function getVariableDeclaredBy(scope: Scope.Scope, node: estree.Identifier) {
  return getScopeIndex(scope).variables.get(node);
}

/**
 * Indexes a scope once. Rules look up every identifier of a file, so scanning the references
 * and the variables of the scope for each of them is quadratic.
 */
function getScopeIndex(scope: Scope.Scope): ScopeIndex {
  let index = SCOPE_INDEX_CACHE.get(scope);
  if (!index) {
    index = { references: new Map(), variables: new Map() };
    for (const reference of scope.references) {
      setIfAbsent(index.references, reference.identifier, reference);
    }
    for (const variable of scope.variables) {
      for (const definition of variable.defs) {
        setIfAbsent(index.variables, definition.name, variable);
      }
    }
    SCOPE_INDEX_CACHE.set(scope, index);
  }
  return index;
}

/** Keeps the first match, like `Array.prototype.find` */
function setIfAbsent<V>(map: Map<unknown, V>, key: unknown, value: V) {
  if (!map.has(key)) {
    map.set(key, value);
  }
}
