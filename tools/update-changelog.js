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
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * This script updates the changelog for the eslint plugin located in
 * packages/analysis/src/jsts/rules/CHANGELOG.md
 *
 * It is automatically run as part of the release_eslint_plugin.yml workflow,
 * which creates a PR with the updated changelog after publishing.
 *
 * To run manually:
 *   node tools/update-changelog.js 3.0.0
 * Requires JIRA_USER and JIRA_TOKEN environment variables.
 */

const version = process.argv[2];

if (!version) {
  throw new Error('Please provide a version');
}

const { JIRA_USER, JIRA_TOKEN } = process.env;
if (!JIRA_USER || !JIRA_TOKEN) {
  throw new Error('Please provide JIRA_USER and JIRA_TOKEN');
}

export const DIRNAME = dirname(fileURLToPath(import.meta.url));
const changelogPath = join(
  DIRNAME,
  '..',
  'packages',
  'analysis',
  'src',
  'jsts',
  'rules',
  'CHANGELOG.md',
);
const changelog = await readFile(changelogPath, 'utf8').catch(() => '');

const startDate = changelog.match(/^## (\d+-\d+-\d+)/)[1];

const HTTP_TOO_MANY_REQUESTS = 429;

/**
 * Fetches a Jira Cloud URL, retrying on HTTP 429 (burst rate limiting) by honoring
 * the `Retry-After` header, up to `maxRetries` attempts.
 */
async function fetchJiraWithRetry(url, options, maxRetries = 5, attempt = 0) {
  const response = await fetch(url, options);
  if (response.status !== HTTP_TOO_MANY_REQUESTS || attempt >= maxRetries) {
    return response;
  }
  const retryAfterSeconds = Number(response.headers.get('Retry-After')) || 1;
  await new Promise(resolve => setTimeout(resolve, retryAfterSeconds * 1000));
  return fetchJiraWithRetry(url, options, maxRetries, attempt + 1);
}

const jql = `project = JS AND labels = eslint-plugin AND resolutiondate > '${startDate}'`;
const response = await fetchJiraWithRetry(
  `https://sonarsource.atlassian.net/rest/api/3/search/jql?jql=${encodeURIComponent(jql)}&fields=key,summary`,
  {
    headers: {
      Authorization: `Basic ${Buffer.from(`${JIRA_USER}:${JIRA_TOKEN}`).toString('base64')}`,
    },
  },
);
if (!response.ok) {
  const errorText = await response.text();
  throw new Error(`Response status: ${response.status} - ${errorText}`);
}

const json = await response.json();
let newVersionStr = `## ${new Date().toISOString().split('T')[0]}, Version ${version}\n\n`;
json.issues.forEach(issue => {
  newVersionStr += `* \[[${issue.key}](https://sonarsource.atlassian.net/browse/${issue.key})] - ${issue.fields.summary}\n`;
});
newVersionStr += '\n';

await writeFile(changelogPath, newVersionStr + changelog);
