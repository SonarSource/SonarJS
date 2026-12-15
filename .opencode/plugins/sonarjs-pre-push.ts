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

import { execFile } from 'node:child_process';
import { join } from 'node:path';

const SHELL_TOOLS = new Set(['bash', 'shell']);
const MAY_PUSH = /\bgit\b.*\bpush\b/s;

interface ToolCall {
  tool: unknown;
  input?: unknown;
}

interface V2Context {
  location: { directory: string };
  tool: {
    hook(name: 'execute.before', callback: (event: ToolCall) => Promise<void>): Promise<unknown>;
  };
}

function repoRoot(directory: string): Promise<string> {
  return new Promise(resolve => {
    execFile(
      'git',
      ['rev-parse', '--show-toplevel'],
      { cwd: directory, encoding: 'utf8' },
      (error, stdout) => resolve(error ? directory : stdout.trim()),
    );
  });
}

async function runHook(
  directory: string,
  input: unknown,
): Promise<{ code: number | null; stderr: string }> {
  const root = await repoRoot(directory);
  return new Promise(resolve => {
    const child = execFile(
      'bash',
      [join(root, '.agents/hooks/pre-push.sh')],
      { cwd: root, encoding: 'utf8', timeout: 900_000 },
      (error, _stdout, stderr) => {
        const code = typeof error?.code === 'number' ? error.code : null;
        resolve({ code: error ? code : 0, stderr });
      },
    );
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(JSON.stringify({ tool_name: 'Bash', tool_input: input }));
  });
}

// Throw the findings when the shared hook blocks the push
async function prePush(directory: string, tool: unknown, input: unknown): Promise<void> {
  if (typeof tool !== 'string' || !SHELL_TOOLS.has(tool.toLowerCase())) {
    return;
  }
  const command = (input as { command?: unknown } | undefined)?.command;
  if (typeof command !== 'string' || !MAY_PUSH.test(command)) {
    return;
  }
  const result = await runHook(directory, input);
  if (result.code === 2 && result.stderr) {
    throw new Error(result.stderr);
  }
}

export default {
  id: 'sonarjs-pre-push',
  async setup(ctx: V2Context) {
    await ctx.tool.hook('execute.before', event =>
      prePush(ctx.location.directory, event.tool, event.input),
    );
  },
  server(input: { directory: string }) {
    return Promise.resolve({
      'tool.execute.before': (event: ToolCall, output: { args?: unknown }) =>
        prePush(input.directory, event.tool, output.args),
    });
  },
};
