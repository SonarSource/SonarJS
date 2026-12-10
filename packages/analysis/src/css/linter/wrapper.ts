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
import stylelint from 'stylelint';
import type { Root, Document } from 'postcss';
import { transform } from './issues/transform.js';
import { createStylelintConfig, type RuleConfig, type CssSyntax } from './config.js';
import { isAlsoCssFile, isCssFile, type Configuration } from '../../common/configuration.js';
import { createCssDialectMap, getCssDialect } from './dialect.js';
import type { CssIssue } from './issues/issue.js';
import type { NormalizedAbsolutePath } from '../../../../shared/src/helpers/files.js';
import { APIError } from '../../contracts/error.js';
import type { FileType } from '../../contracts/file.js';
import { isFsCacheReplayError } from '../../../../shared/src/fs-cache/hook.js';

interface LintResult {
  issues: CssIssue[];
  root?: Root | Document;
}

const testFileConfigs = new Map<CssSyntax, stylelint.Config>();

/**
 * A wrapper of Stylelint linter
 */
export class LinterWrapper {
  /**
   * The stored rules from the active quality profile.
   * Set by `initialize()` and consumed by `lint()` for files using MAIN rule selection.
   */
  private rules: RuleConfig[] | undefined;
  private readonly configs = new Map<CssSyntax, stylelint.Config>();
  private dialects = createCssDialectMap();
  private configuration: Configuration | undefined;
  private baseDir: NormalizedAbsolutePath | undefined;

  /**
   * Initializes the linter with a set of rules from the active quality profile.
   * After calling this, lint() can analyze MAIN and TEST files.
   * Mirrors the Linter.initialize() pattern used for JS/TS analysis.
   *
   * When called with an empty rules array, the linter remains initialized
   * with an empty config.
   *
   * @param rules the CSS rules from the active quality profile
   * @param baseDir the analysis root for resolving Stylelint's filesystem configuration
   * @param configuration the configured standalone dialect and embedded stylesheet suffixes
   */
  initialize(
    rules: RuleConfig[],
    baseDir?: NormalizedAbsolutePath,
    configuration?: Configuration,
  ): void {
    this.rules = rules;
    this.configs.clear();
    this.configuration = configuration;
    this.dialects = createCssDialectMap(this.configuration);
    this.baseDir = baseDir;
  }

  /**
   * Whether the current initialized configuration has at least one active rule.
   */
  hasActiveRules(): boolean {
    return (this.rules?.length ?? 0) > 0;
  }

  /**
   * Lints a stylesheet and returns both issues and the PostCSS root.
   *
   * The PostCSS root from Stylelint's internal parse is returned so callers
   * can compute metrics and highlighting without parsing the file a second time.
   *
   * Files using MAIN rule selection use the stored config from `initialize()`.
   * Files using TEST rule selection use a shared empty-rules config.
   *
   * @param filePath the path of the stylesheet
   * @param fileContent the stylesheet source code
   * @param ruleFileType whether MAIN or TEST rules should be selected
   * @returns the found issues and the PostCSS AST root
   */
  async lint(
    filePath: NormalizedAbsolutePath,
    fileContent: string,
    ruleFileType: FileType = 'MAIN',
  ): Promise<LintResult> {
    if (!this.rules) {
      throw APIError.linterError(`Linter does not exist.`);
    }

    // Stylelint's default node_modules glob uses picomatch globstars, which do not match line
    // terminators in 4.0.7. Preserve the default exclusion until the upstream fix is released.
    if (/[\n\r\u2028\u2029]/.test(filePath) && filePath.split('/').includes('node_modules')) {
      return { issues: [], root: undefined };
    }

    const syntax =
      !isCssFile(filePath, this.configuration?.cssSuffixes) &&
      isAlsoCssFile(filePath, this.configuration?.cssAdditionalSuffixes)
        ? 'embedded'
        : getCssDialect(filePath, this.dialects);
    const configs = ruleFileType === 'TEST' ? testFileConfigs : this.configs;
    let config = configs.get(syntax);
    if (!config) {
      config = createStylelintConfig(ruleFileType === 'TEST' ? [] : this.rules, syntax);
      configs.set(syntax, config);
    }
    const options: stylelint.LinterOptions = {
      code: fileContent,
      codeFilename: filePath,
      config,
      // Worker process cwd is not necessarily the project root, especially in SQAA.
      // Recording and replay must resolve .stylelintignore against the same portable root.
      cwd: this.baseDir,
    };

    return stylelint
      .lint(options)
      .catch(err => {
        if (isFsCacheReplayError(err)) {
          throw err;
        }
        throw APIError.linterError(`Linter failed to parse file ${filePath}: ${err}`);
      })
      .then(result => ({
        issues: transform(result.results, filePath),
        root: result.results[0]?._postcssResult?.root,
      }));
  }
}

/**
 * The global Stylelint linter wrapper
 */
export const linter = new LinterWrapper();
