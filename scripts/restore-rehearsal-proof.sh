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
# otherwise, 2 for a refusal that touched nothing.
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
items=missing
sources=missing
password=$(od -An -tx1 -N 24 /dev/urandom | tr -d ' \n')

# Always at the end: remove what this run made, then the leftover and leak readings and the line PROOF END.
finish() {
  if [ "$started" -eq 1 ]; then docker rm -f -v restore-rehearsal; fi
  if [ "$work_made" -eq 1 ]; then
    gpgconf --homedir "$key_home" --kill gpg-agent
    if [ -d "$work/restore-rehearsal/gnupg" ]; then gpgconf --homedir "$work/restore-rehearsal/gnupg" --kill gpg-agent; fi
    cd "$log_dir" && rm -rf "$work"
  fi
  local containers folder lines_password lines_pgp
  containers=$(docker ps -a --filter name=restore-rehearsal -q | wc -l | tr -d ' ')
  if [ -n "$work" ] && [ -e "$work" ]; then folder=present; else folder=absent; fi
  echo "LEFTOVERS container $containers folder $folder"
  sleep 1 # tee has written every line before the counts
  lines_password=$(grep -cF "$password" "$log")
  lines_pgp=$(grep -c 'BEGIN PGP' "$log")
  echo "LEAK CHECK password $lines_password pgp $lines_pgp"
  if [ "$status" -ne 2 ]; then
    status=1
    if [ "$passed" -eq 1 ] && [ "$containers" = 0 ] && [ "$folder" = absent ] && [ "$lines_password" = 0 ] && [ "$lines_pgp" = 0 ]; then
      status=0
    fi
  fi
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
[ -z "$(docker ps -a --filter name=restore-rehearsal -q)" ] || refuse "a container named restore-rehearsal exists"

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
