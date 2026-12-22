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
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getNodeLocation, getNodeRange } from '../../../../src/jsts/rules/helpers/location.js';

test('location helpers identify missing ESLint position data', () => {
  const node = { type: 'Identifier', name: 'value' } as const;
  assert.throws(() => getNodeRange(node), /Missing range on Identifier/);
  assert.throws(() => getNodeLocation(node), /Missing location on Identifier/);
});
