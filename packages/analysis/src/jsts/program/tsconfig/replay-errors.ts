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
import { isFsCacheReplayError } from '../../../../../shared/src/fs-cache/hook.js';

/**
 * Runs a filesystem lookup like ts.sys does, mapping ordinary failures to `fallback`, except
 * that filesystem cache replay errors propagate unchanged: ts.sys would swallow them.
 */
export function lookUpFileSystem<T>(lookup: () => T, fallback: T): T {
  try {
    return lookup();
  } catch (e) {
    if (isFsCacheReplayError(e)) {
      throw e;
    }
    return fallback;
  }
}

/**
 * TypeScript converts exceptions thrown by config-host callbacks into ordinary diagnostics.
 * The trap records the first filesystem cache replay error raised by a guarded callback and
 * rethrows it unchanged once the TypeScript stage returns, so callers can still recognize it.
 */
export function createReplayErrorTrap() {
  let replayError: Error | undefined;
  return {
    guard<A extends unknown[], R>(callback: (...args: A) => R): (...args: A) => R {
      return (...args) => {
        try {
          return callback(...args);
        } catch (e) {
          if (isFsCacheReplayError(e)) {
            replayError ??= e;
          }
          throw e;
        }
      };
    },
    run<T>(stage: () => T): T {
      let result: T;
      try {
        result = stage();
      } catch (e) {
        throw replayError ?? e;
      }
      if (replayError) {
        throw replayError;
      }
      return result;
    },
  };
}
