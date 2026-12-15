#!/usr/bin/env bash
# Pre-push agent hook: runs the quick mise checks of the changed areas.
# Exit 2 with a summary on stderr only for findings in the code.
# Any other problem (setup, tools, network, crash) exits 0 silently.

FINDINGS=42
MAX_TASKS=5
MAX_LINES=30
ENV_ERRORS='^\[[^]]+\] npm error code (E401|E403|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_GET_ISSUER_CERT_LOCALLY)$'

tasks_for() {
  case "$1" in
    packages/analysis/src/jsts/rules/S[0-9]*/*) echo lint:bridge test:bridge:files ;;
    packages/* | tools/* | typings/* | patches/* | package.json | package-lock.json | knip.json) echo lint:bridge ;;
    .agents/hooks/* | .opencode/plugins/* | .github/tests/* | .github/workflows/build.yml) echo test:ci ;;
    *) ;;
  esac
}

is_push() {
  sed -E "s/'[^']*'/x/g; s/\"[^\"]*\"/x/g" | tr ';&|()' '\n' |
    grep -Eq '^[[:space:]]*([A-Za-z_][A-Za-z0-9_]*=[^[:space:]]*[[:space:]]+)*git([[:space:]]+(-[Cc][[:space:]]+[^[:space:]]+|--?[A-Za-z][A-Za-z-]*(=[^[:space:]]+)?))*[[:space:]]+push([[:space:]]|$)'
}

log() {
  printf '%s %s\n' "$(date '+%Y-%m-%dT%H:%M:%S')" "$(echo $*)" >>"$LOG"
}

main() {
  # Only act on a push
  local input cmd
  input=$(cat)
  command -v mise >/dev/null || return 0
  cmd=$(MISE_EXEC_AUTO_INSTALL=false mise --no-hooks exec jq -- jq -r '.tool_input.command // empty' <<<"$input" 2>/dev/null) || return 0
  is_push <<<"$cmd" || return 0

  # Collect the changed files
  local root base changed
  root=$(git rev-parse --show-toplevel 2>/dev/null) || return 0
  cd "$root" || return 0
  LOG="$(git rev-parse --git-path agent-hooks)/pre-push.log"
  mkdir -p "$(dirname "$LOG")" || return 0
  [[ -d node_modules ]] || { log "skip: node_modules is missing"; return 0; }
  base=$(git merge-base origin/master HEAD 2>/dev/null) || { log "skip: no merge base with origin/master"; return 0; }
  changed=$(git diff --name-only --no-renames "$base" && git ls-files --others --exclude-standard) || return 0

  # Select the tasks of the changed areas
  local tasks
  tasks=$(while read -r file; do [[ -n "$file" ]] && tasks_for "$file"; done <<<"$changed" | tr ' ' '\n' | sort -u)
  [[ -n "$tasks" ]] || return 0

  # Keep the tasks whose tools are ready
  local ready="" group task
  for group in $(for task in $tasks; do echo "doctor:$(echo "$task" | cut -d: -f1-2)"; done | sort -u); do
    if mise run -q "$group" >/dev/null 2>&1; then
      ready="$ready $(echo "$tasks" | grep -E "^${group#doctor:}(:|$)")"
    else
      log "skip: $group is blocked"
    fi
  done
  [[ -n "${ready// /}" ]] || return 0

  # Run the tasks in parallel, then the tests of the changed rules
  local args=() output="" status=0 failed rule_tests="" last
  last="$(dirname "$LOG")/last-findings"
  for task in $ready; do [[ "$task" == test:bridge:files ]] || args+=(::: "$task"); done
  [[ " $ready " == *" test:bridge:files "* ]] && rule_tests=$(sed -nE 's#^(packages/analysis/src/jsts/rules/S[0-9]+)/.*#\1#p' <<<"$changed" | sort -u | while read -r dir; do [[ -d "$dir" ]] && find "$dir" -name '*.test.ts'; done | sort)
  [[ ${#args[@]} -gt 0 ]] && { output=$(mise run -q -c --output prefix "${args[@]:1}" 2>&1) || status=1; }
  # shellcheck disable=SC2086 # one argument for each test file
  [[ -n "$rule_tests" ]] && { output+=$'\n'$(mise run -q -c --output prefix test:bridge:files $rule_tests 2>&1) || status=1; }
  [[ "$status" -eq 0 ]] && { rm -f "$last"; log "pass:$ready"; return 0; }
  failed=$(sed -nE 's/^\[([^]]+)\] (ERROR task failed|exited with status [0-9]+).*/\1/p' <<<"$output" | sort -u)
  [[ -n "$failed" ]] || { log "skip: mise failed with no failed task"; return 0; }

  # Report only failures in the code
  local report="" findings="" count=0 lines
  for task in $failed; do
    lines=$(grep -F "[$task]" <<<"$output" | grep -vE 'WARN|ERROR task failed|exited with status|^\[[^]]+\] *(> .*)?$|^\[[^]]+\] (Generating|Proto generation) ')
    if grep -Fq "[$task] exited with status 127" <<<"$output" || grep -Eq "$ENV_ERRORS" <<<"$lines"; then
      log "skip: $task failed for an environment reason"
      continue
    fi
    count=$((count + 1))
    findings="$findings $task"
    [[ "$count" -le "$MAX_TASKS" ]] && report="$report$(tail -n "$MAX_LINES" <<<"$lines")"$'\n'
  done
  [[ "$count" -gt 0 ]] || return 0

  # Block the same findings on unchanged code only once
  local fingerprint
  fingerprint=$({ echo "$findings"; grep -v duration_ms <<<"$report" | sed -E 's/[0-9]+([.][0-9]+)?ms//g'; git diff "$base"; git ls-files --others --exclude-standard | git hash-object --stdin-paths; } | git hash-object --stdin)
  [[ "$(cat "$last" 2>/dev/null)" == "$fingerprint" ]] && { log "skip: same findings as the last push:$findings"; return 0; }
  echo "$fingerprint" >"$last"
  log "findings:$findings"
  printf '%s\nThe pre-push checks found problems in:%s. Fix them, then push again.\n' "$report" "$findings" >&2
  return "$FINDINGS"
}

main
[[ $? -eq "$FINDINGS" ]] && exit 2
exit 0
