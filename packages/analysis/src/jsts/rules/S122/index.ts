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
import stylistic from '@stylistic/eslint-plugin';
import { interceptReport } from '../helpers/decorators/interceptor.js';
import { generateMeta } from '../helpers/generate-meta.js';
import * as meta from './generated-meta.js';

const upstreamRule = stylistic.rules['max-statements-per-line'];

// Stylistic v6 adds an autofix, but S122 does not declare quickfix support.
export const rule = interceptReport(
  {
    ...upstreamRule,
    meta: generateMeta(meta, { ...upstreamRule.meta, fixable: undefined }),
  },
  (context, descriptor) => {
    delete descriptor.fix;
    context.report(descriptor);
  },
);
