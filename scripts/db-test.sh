#!/usr/bin/env bash
# Runs the pgTAP tests in supabase/tests/ on the Supabase CLI's local Postgres,
# reset from supabase/migrations/ with no seed (ADR 0018). CI runs the same
# script. Usage: bash scripts/db-test.sh [test files...]
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"

# 1. Toolchain.
for tool in docker supabase psql; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "db-test: '$tool' is not on PATH. Run inside 'devenv shell' (or install the Supabase CLI and psql) with Docker running." >&2
    exit 2
  fi
done
if ! docker info >/dev/null 2>&1; then
  echo "db-test: Docker isn't running. Start Docker and try again." >&2
  exit 2
fi
supabase --version
psql --version

# 2. Migration names. The CLI only applies <version>_<name>.sql files.
bad_names=0
for path in supabase/migrations/*; do
  name=$(basename "$path")
  if ! [[ $name =~ ^[0-9]{14}_[A-Za-z0-9_]+\.sql$ ]]; then
    echo "FAIL migration name: supabase/migrations/$name doesn't match <14-digit version>_<name>.sql" >&2
    bad_names=1
  fi
done
if [ "$bad_names" -ne 0 ]; then
  exit 1
fi

# 3. Start the local database if it isn't running, then rebuild it from the
# migrations with no seed.
if ! supabase status >/dev/null 2>&1; then
  supabase db start
fi
supabase db reset --no-seed --yes

# 4. Connection string, always from the local stack, and the guards.
DB_URL=$(supabase status -o env | sed -n 's/^DB_URL="\{0,1\}\([^"]*\)"\{0,1\}$/\1/p')
if [ -z "$DB_URL" ]; then
  echo "db-test: 'supabase status -o env' printed no DB_URL." >&2
  exit 1
fi

sql() {
  psql "$DB_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "$1"
}

file_versions=$(for path in supabase/migrations/*.sql; do basename "$path" | cut -d_ -f1; done | sort)
applied_versions=$(sql 'select version from supabase_migrations.schema_migrations order by version' | sort)
if [ "$file_versions" != "$applied_versions" ]; then
  echo "FAIL migration set: supabase_migrations.schema_migrations doesn't match supabase/migrations/" >&2
  only_files=$(comm -23 <(echo "$file_versions") <(echo "$applied_versions"))
  only_applied=$(comm -13 <(echo "$file_versions") <(echo "$applied_versions"))
  for version in $only_files; do
    echo "  not applied: $(basename supabase/migrations/"$version"_*.sql)" >&2
  done
  for version in $only_applied; do
    echo "  applied but no file: $version" >&2
  done
  exit 1
fi
echo "migration set OK: $(echo "$file_versions" | grep -c .) migrations applied"

rows=$(sql 'select (select count(*) from auth.users) + (select count(*) from public.organizations)')
if [ "$rows" != "0" ]; then
  echo "FAIL clean database: auth.users and public.organizations should be empty after the reset, found $rows rows" >&2
  exit 1
fi
echo "clean database OK"

# 5. Run one file. Sets REASON (empty on pass) and TESTS, and leaves the
# output in $OUT.
OUT=$(mktemp)
trap 'rm -f "$OUT"' EXIT

run_file() {
  local file=$1 status=0
  REASON=''
  TESTS=0
  PGOPTIONS='-c client_min_messages=warning -c statement_timeout=300000' \
    psql "$DB_URL" -X -q -A -t -v ON_ERROR_STOP=1 -f "$file" >"$OUT" 2>&1 || status=$?

  local plans planned ran
  plans=$(grep -cE '^1\.\.[0-9]+$' "$OUT" || true)
  ran=$(grep -cE '^(not )?ok [0-9]+' "$OUT" || true)
  TESTS=$ran
  if [ "$status" -ne 0 ]; then
    REASON="psql exited with status $status (SQL error)"
  elif [ "$plans" -eq 0 ]; then
    REASON='missing plan line'
  elif [ "$plans" -gt 1 ]; then
    REASON='more than one plan line'
  else
    planned=$(grep -E '^1\.\.[0-9]+$' "$OUT" | cut -d. -f3)
    if [ "$planned" -eq 0 ]; then
      REASON='plan is 1..0'
    elif grep -qE '^not ok [0-9]+' "$OUT"; then
      REASON="not ok: $(grep -E '^not ok [0-9]+' "$OUT" | paste -sd ';' -)"
    elif [ "$ran" -ne "$planned" ]; then
      REASON="planned $planned, ran $ran"
    elif grep -qE '^# Looks like' "$OUT"; then
      REASON=$(grep -E '^# Looks like' "$OUT" | head -n 1)
    fi
  fi
  [ -z "$REASON" ]
}

if [ "$#" -gt 0 ]; then
  test_files=("$@")
else
  test_files=(supabase/tests/*.sql)
fi

passed=0
failed=0
for file in "${test_files[@]}"; do
  if run_file "$file"; then
    echo "PASS $file ($TESTS tests)"
    passed=$((passed + 1))
  else
    echo "FAIL $file: $REASON"
    sed 's/^/    /' "$OUT"
    failed=$((failed + 1))
  fi
done

# 6. Self-check: the runner must still tell a passing file from a failing one.
self_check_failed=0
for fixture in scripts/db-test-fixtures/*.sql; do
  name=$(basename "$fixture")
  if run_file "$fixture"; then
    outcome=pass
  else
    outcome=fail
  fi
  case "$name" in
    pass_*) expected=pass ;;
    fail_*) expected=fail ;;
    *) expected=unknown ;;
  esac
  # A fail_* fixture names the reason it must fail with, so a runner check
  # that stops working can't hide behind another check that still fails it.
  expected_reason=$(sed -n 's/^-- expect-reason: //p' "$fixture" | head -n 1)
  if [ "$expected" = fail ] && [ -z "$expected_reason" ]; then
    echo "runner self-check failed: $fixture has no '-- expect-reason:' line"
    self_check_failed=1
  elif [ "$outcome" = fail ] && [ -n "$expected_reason" ] &&
    [ "${REASON#"$expected_reason"}" = "$REASON" ]; then
    echo "runner self-check failed: $fixture (expected reason '$expected_reason', got '$REASON')"
    sed 's/^/    /' "$OUT"
    self_check_failed=1
  elif [ "$outcome" = "$expected" ]; then
    if [ "$outcome" = pass ]; then
      echo "self-check: $name passed as expected ($TESTS tests)"
    else
      echo "self-check: $name failed as expected: $REASON"
    fi
  else
    echo "runner self-check failed: $fixture (expected $expected, got $outcome${REASON:+: $REASON})"
    sed 's/^/    /' "$OUT"
    self_check_failed=1
  fi
done

# 7. Summary.
echo "$passed passed, $failed failed"
if [ "$self_check_failed" -ne 0 ]; then
  echo "runner self-check failed"
fi
if [ "$failed" -ne 0 ] || [ "$self_check_failed" -ne 0 ]; then
  exit 1
fi
