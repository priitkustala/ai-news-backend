#!/usr/bin/env bash
# The host proof of the restore rehearsal of README.md (priitkustala/ai-news#241, settlement 198). The orchestrator
# runs it on the host; a story box has no docker. Its three arguments: the README file, the running source database
# container, the log file. It makes a throwaway GnuPG key and a throwaway password, dumps the source database with
# the three flags of the workflow backup database, encrypts the dump to the throwaway key, then runs the command
# lines of steps 2 to 6 of the section Restore rehearsal of the README in order, as written, and at the end removes
# what it made. Its work folder is made by mktemp -d under the temporary folder of the shell: on the Windows host the
# gpg agent does not start when the path of a GnuPG home is long, so every GnuPG home it uses, the throwaway key home
# and the gnupg folder the README steps make, stands under that short path. Everything it prints is also appended to
# the log file; its last line is PROOF END and the exit code: 0 when the proof passed and nothing is left, 1
# otherwise, 2 for a refusal that touched nothing. A failed docker listing is never read as no container: at the
# start it refuses, at the end it prints CHECK FAILED; a failed cleanup command prints CLEANUP FAILED; either way
# the proof does not end 0.
set -u

if [ "$#" -ne 3 ]; then
  echo "usage: restore-rehearsal-proof.sh <README file> <source database container> <log file>" >&2
  exit 2
fi
readme=$1
source_container=$2
if ! log_dir=$(cd "$(dirname "$3")" && pwd); then
  echo "REFUSED: the folder of the log file does not exist" >&2
  exit 2
fi
log="$log_dir/$(basename "$3")"
work= # set by mktemp -d after the refusal checks

exec > >(tee -a "$log") 2>&1
tee_pid=$!

status=1 # 2 for a refusal; the end check makes it 0 only for a passed proof that left nothing
passed=0
started=0
work_made=0
cleanup_ok=1 # 0 when a cleanup command failed
items=missing
sources=missing
rehearsal_count=  # set by count_rehearsal
rehearsal_error=  # set by count_rehearsal when the listing fails
containers=unknown
folder=present
lines_password=unknown
lines_pgp=unknown
password=$(od -An -tx1 -N 24 /dev/urandom | tr -d ' \n')

# The containers named restore-rehearsal: sets rehearsal_count, or sets rehearsal_error and returns 1. A failed
# listing, or a line of it that is not a container id, is never read as no container.
count_rehearsal() {
  local out rc not_id=$'[^0-9a-f\n]'
  out=$(docker ps -a --filter name=restore-rehearsal -q 2>&1)
  rc=$?
  if [ "$rc" -ne 0 ]; then
    rehearsal_error="docker ps exit $rc: ${out//$'\n'/ }"
    return 1
  fi
  if [[ $out =~ $not_id ]]; then
    rehearsal_error="docker ps printed a line that is not a container id: ${out//$'\n'/ }"
    return 1
  fi
  if [ -z "$out" ]; then
    rehearsal_count=0
    return 0
  fi
  rehearsal_count=$(printf '%s\n' "$out" | wc -l | tr -d ' ')
}

# One cleanup command, its name first: what it prints is shown; when it fails, the line CLEANUP FAILED names it with
# its exit code and what it printed, and the proof cannot end 0.
cleanup_step() {
  local name=$1 out rc
  shift
  out=$("$@" 2>&1)
  rc=$?
  if [ -n "$out" ]; then echo "$out"; fi
  if [ "$rc" -ne 0 ]; then
    echo "CLEANUP FAILED: $name: exit $rc: ${out//$'\n'/ }"
    cleanup_ok=0
  fi
}

# Removes what this run made: the container when this run started it, the gpg agents of both GnuPG homes, the work
# folder.
cleanup() {
  if [ "$started" -eq 1 ]; then
    cleanup_step "the removal of the container restore-rehearsal" docker rm -f -v restore-rehearsal
  fi
  if [ "$work_made" -eq 0 ]; then return; fi
  cleanup_step "the stop of the gpg agent of the throwaway GnuPG home" gpgconf --homedir "$key_home" --kill gpg-agent
  if [ -d "$work/restore-rehearsal/gnupg" ]; then
    cleanup_step "the stop of the gpg agent of restore-rehearsal/gnupg" \
      gpgconf --homedir "$work/restore-rehearsal/gnupg" --kill gpg-agent
  fi
  if ! cd "$log_dir"; then
    echo "CLEANUP FAILED: the change to the folder of the log file"
    cleanup_ok=0
  fi
  cleanup_step "the removal of the work folder" rm -rf "$work"
}

# The line LEFTOVERS: the containers named restore-rehearsal and the work folder. A failed inspection prints
# CHECK FAILED with its cause, and the count stays unknown, never 0.
leftovers() {
  if count_rehearsal; then
    containers=$rehearsal_count
  else
    echo "CHECK FAILED: the inspection of containers named restore-rehearsal: $rehearsal_error"
    containers=unknown
  fi
  if [ -n "$work" ] && [ -e "$work" ]; then folder=present; else folder=absent; fi
  echo "LEFTOVERS container $containers folder $folder"
}

# The line LEAK CHECK: the lines of the log that hold the password or an armored PGP block.
leak_check() {
  sleep 1 # tee has written every line before the counts
  lines_password=$(grep -cF "$password" "$log")
  lines_pgp=$(grep -c 'BEGIN PGP' "$log")
  echo "LEAK CHECK password $lines_password pgp $lines_pgp"
}

# The exit code: a refusal stays 2; 0 only for a passed proof whose cleanup succeeded and whose checks read nothing
# left and nothing leaked.
end_status() {
  if [ "$status" -eq 2 ]; then return; fi
  status=1
  if [ "$passed" -eq 1 ] && [ "$cleanup_ok" -eq 1 ] && [ "$containers" = 0 ] && [ "$folder" = absent ] \
    && [ "$lines_password" = 0 ] && [ "$lines_pgp" = 0 ]; then
    status=0
  fi
}

# Always at the end: remove what this run made, then the leftover and leak readings and the line PROOF END.
finish() {
  cleanup
  leftovers
  leak_check
  end_status
  echo "PROOF END $status"
  exec >&- 2>&-
  wait "$tee_pid"
  exit "$status"
}
trap finish EXIT
trap 'exit 1' INT TERM

refuse() {
  echo "REFUSED: $1"
  status=2
  exit 2
}

fail() {
  echo "PROOF FAILED $1"
  exit 1
}

# The command lines of the blocks of the section Restore rehearsal, each as its step number, a tab and the line
# without its indent; the section and step rules are those of test/readme-restore-blocks.test.mjs.
command_lines() {
  awk '
    { sub(/\r$/, "") }
    $0 == "## Restore rehearsal" { inside = 1; next }
    !inside { next }
    /^## / { exit }
    /^[ \t]*```$/ { block = !block; next }
    block { line = $0; sub(/^[ \t]+/, "", line); if (line != "") print step "\t" line; next }
    /^[0-9]+\. / { step = $0 + 0 }
  ' "$readme"
}

# A line that holds pg_isready, repeated until it answers 0: at most 30 times, 2 seconds apart.
wait_ready() {
  local try
  for try in $(seq 1 30); do
    if eval "$1" < /dev/null; then return 0; fi
    echo "not ready, try $try of 30"
    sleep 2
  done
  return 1
}

# A line that holds count(*): its output must be a whole number, kept as the count of items or of sources.
count_line() {
  local out
  out=$(eval "$1" < /dev/null) || return 1
  if ! [[ $out =~ ^[0-9]+$ ]]; then
    echo "the count is not a whole number"
    return 1
  fi
  echo "COUNT $out"
  case $1 in
    *public.items*) items=$out ;;
    *app_private.sources*) sources=$out ;;
    *) echo "the count is neither of public.items nor of app_private.sources"; return 1 ;;
  esac
}

# One README line in this shell: read gets the throwaway password, the gpg import gets the secret key, every other
# line gets no input.
run_line() {
  local line=$1 words
  read -r -a words <<< "$line"
  if [[ $line == *'docker run'* ]]; then started=1; fi
  if [ "${words[0]}" = read ]; then
    eval "$line" <<< "$password"
  elif [ "${words[0]}" = gpg ] && [ "${words[${#words[@]}-1]}" = --import ]; then
    eval "$line" < "$secret_key"
  elif [[ $line == *pg_isready* ]]; then
    wait_ready "$line"
  elif [[ $line == *'count(*)'* ]]; then
    count_line "$line"
  else
    eval "$line" < /dev/null
  fi
}

[ -f "$readme" ] || refuse "the README file does not exist"
running=$(docker inspect -f '{{.State.Running}}' "$source_container")
[ "$running" = true ] || refuse "the source container $source_container is not running"
count_rehearsal || refuse "the inspection of containers named restore-rehearsal failed: $rehearsal_error"
[ "$rehearsal_count" -eq 0 ] || refuse "a container named restore-rehearsal exists"

steps=()
texts=()
while IFS=$'\t' read -r n text; do
  if [[ $n =~ ^[0-9]+$ ]] && [ "$n" -ge 2 ] && [ "$n" -le 6 ]; then
    steps+=("$n")
    texts+=("$text")
  fi
done < <(command_lines)
for n in 2 3 4 5 6; do
  [[ " ${steps[*]} " == *" $n "* ]] || fail "step $n: the README has no command line for this step"
done
admins=$(for i in "${!texts[@]}"; do
  if [ "${steps[$i]}" -ge 4 ] && [[ ${texts[$i]} =~ psql\ -U\ ([^ ]+) ]]; then echo "${BASH_REMATCH[1]}"; fi
done | sort -u)
[ -n "$admins" ] && [ "$(echo "$admins" | wc -l)" -eq 1 ] || fail "setup: steps 4 to 6 do not name one psql user"

work=$(mktemp -d) && [ -d "$work" ] || { work=; fail "setup: the work folder"; }
work_made=1
key_home="$work/gnupg-proof"
secret_key="$work/secret-key.asc"
public_key="$work/public-key.asc"
plain="$work/database-dump-plain.sql"
# Git Bash on Windows refuses mkdir -m 700; a plain mkdir and then chmod 700 passes there.
mkdir "$key_home" && chmod 700 "$key_home" || fail "setup: the throwaway GnuPG home"
gpg --homedir "$key_home" --batch --passphrase '' --quick-gen-key 'restore proof' default default never \
  || fail "setup: the throwaway key"
gpg --homedir "$key_home" --batch --pinentry-mode loopback --passphrase '' --armor --export-secret-keys 'restore proof' > "$secret_key" \
  && [ -s "$secret_key" ] || fail "setup: the export of the secret key"
gpg --homedir "$key_home" --batch --armor --export 'restore proof' > "$public_key" \
  && [ -s "$public_key" ] || fail "setup: the export of the public key"
mkdir "$work/restore-rehearsal" && cd "$work/restore-rehearsal" || fail "setup: the folder restore-rehearsal"
docker exec "$source_container" pg_dump -U "$admins" -h localhost -d postgres --schema=public --schema=app_private --no-owner > "$plain" \
  && [ -s "$plain" ] || fail "setup: the dump of the source database"
gpg --homedir "$key_home" --batch --yes --recipient-file "$public_key" --output database-dump-241.gpg --encrypt "$plain" \
  || fail "setup: the encryption of the dump"
rm -f "$plain"
echo "the encrypted dump database-dump-241.gpg is made"

for i in "${!texts[@]}"; do
  line=${texts[$i]//"<run id>"/241}
  echo "step ${steps[$i]}: $line"
  run_line "$line" || fail "step ${steps[$i]}: $line"
done

if [[ $items =~ ^[0-9]+$ ]] && [[ $sources =~ ^[0-9]+$ ]] && [ "$items" -gt 0 ] && [ "$sources" -gt 0 ]; then
  echo "PROOF PASSED items $items sources $sources"
  passed=1
else
  fail "counts: items $items sources $sources"
fi
exit 0
