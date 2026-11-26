# shellcheck shell=bash
# issue-update.sh: the update record store (spec docs/specs/issue-update-flow.md,
# "Store and record"; U18, U19). Sourced by bin/issue-update and later by
# bin/issues-landed. It defines variables and functions only.
#
# Store: ~/.pi/artifacts/issue-updates/ with <stem>.json (a record),
# <stem>.lock (the record's lock file; it stays on disk, and its presence does
# not mean that the record is busy) and cleared.jsonl. The stem is
# <owner>__<repo>__<issue>__<sha7 of the merge commit>.

IU_DIR=$HOME/.pi/artifacts/issue-updates
# How long a writer waits for a record's lock before it gives up (exit 7).
IU_LOCK_WAIT_SECONDS=5
IU_LOCK_POLL_SECONDS=0.1
IU_SEGMENT_RE='^[A-Za-z0-9._-]+$'
# shellcheck disable=SC2034 # used by the scripts that source this file
IU_STEM_RE='^[A-Za-z0-9._-]+__[A-Za-z0-9._-]+__[0-9]+__[0-9a-f]{7}$'
# The bounds of reconcile (spec "CLI surface", U30): one gh or git fetch call,
# and one whole pass. ISSUE_UPDATE_CALL_SECONDS and ISSUE_UPDATE_PASS_SECONDS
# override them for tests.
# shellcheck disable=SC2034 # read by name through iu_bound_seconds
RECONCILE_CALL_SECONDS=15
# shellcheck disable=SC2034
RECONCILE_PASS_SECONDS=60
IU_RUN_BOUNDED=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/run-bounded

# The record fields that brief and reconcile use, with their types. A record
# that holds another type (an array, an object), an empty required value, a
# control character (C0, DEL or C1) or more than one JSON value is refused
# before any field is read. The merge must be exactly 40 hex characters:
# \A and \z anchor the whole value (jq's "$" also matches before a final
# newline).
# text: a non-empty string with no control character (C0, DEL or C1).
IU_TEXT_DEF='def text: type == "string" and length > 0
		and (explode | all(. >= 32 and . != 127 and (. < 128 or . > 159)));'
# shellcheck disable=SC2016 # jq program
IU_RECORD_OK=$IU_TEXT_DEF'
	length == 1 and (.[0] | type == "object"
	and (.repo | text) and (.landed | text) and (.integration | text) and (.branch | text)
	and (.main | text) and (.state | text)
	and (.issue | type == "number" and . == floor and . > 0)
	and (.merge | type == "string" and length == 40 and test("\\A[0-9a-f]{40}\\z"))
	and (.default == null or (.default | text)) and (.comment == null or (.comment | text)))'

# iu_read_record <file>: print one validated snapshot of the record, as jq
# parsed it: jq reads the file once, and its own output is what is validated
# and what the caller reads every field from. (A shell capture of the raw
# file drops NUL bytes, so the validated text could differ from the file that
# jq would parse.) Return 1 when the file is gone, 2 when it is malformed.
iu_read_record() {
	local snap
	if ! snap=$(jq -c . -- "$1" 2>/dev/null); then
		[ -e "$1" ] || return 1
		return 2
	fi
	jq -s -e "$IU_RECORD_OK" <<<"$snap" >/dev/null 2>&1 || return 2
	printf '%s\n' "$snap"
}

# iu_bound_seconds <name> <override>: the override when it is a whole number,
# else the constant named.
iu_bound_seconds() {
	if [[ ${2:-} =~ ^[0-9]+$ ]]; then printf '%s\n' "$2"; else printf '%s\n' "${!1}"; fi
}

# iu_gh <seconds> <out> <err> <gh args...>: run gh through run-bounded with
# its stdout and stderr in the files named, byte for byte (a shell capture
# drops NUL bytes, so jq must parse the file that gh wrote). The lock
# descriptor 9 is not passed on to gh. Return gh's exit code (124 at the
# bound).
iu_gh() {
	local seconds=$1 out=$2 err=$3
	shift 3
	"$IU_RUN_BOUNDED" "$seconds" gh "$@" >"$out" 2>"$err" 9>&- </dev/null
}

# iu_read_issue <owner/repo> <issue> <seconds>: read the issue with
# gh api repos/<repo>/issues/<n> and print one word: open, closed,
# pull-request (the answer has a pull_request key), none (404), timeout (the
# bound was reached) or error (any other failure, or an answer that is not
# one JSON object).
iu_read_issue() {
	local dir rc
	dir=$(mktemp -d "${TMPDIR:-/tmp}/issue-update-gh.XXXXXX") || {
		echo error
		return 0
	}
	iu_gh "$3" "$dir/out" "$dir/err" api "repos/$1/issues/$2"
	rc=$?
	if [ "$rc" = 124 ]; then
		echo timeout
	elif [ "$rc" != 0 ]; then
		if grep -q '(HTTP 404)' "$dir/err"; then echo none; else echo error; fi
	else
		jq -s -r 'if length == 1 and (.[0] | type) == "object" then .[0]
			| if has("pull_request") then "pull-request" elif .state == "closed" then "closed"
			elif .state == "open" then "open" else "error" end else "error" end' "$dir/out" 2>/dev/null || echo error
	fi
	rm -rf "$dir"
}

# iu_read_default <owner/repo> <seconds>: read the default branch with
# gh api repos/<repo> --jq .default_branch and print "=<branch>", timeout or
# error. jq reads gh's output file as text: a branch that is empty, holds a
# control character (also NUL) or is not a valid branch name is an error,
# since a record that holds it would be refused by iu_read_record.
iu_read_default() {
	local dir rc branch
	dir=$(mktemp -d "${TMPDIR:-/tmp}/issue-update-gh.XXXXXX") || {
		echo error
		return 0
	}
	iu_gh "$2" "$dir/out" "$dir/err" api "repos/$1" --jq .default_branch
	rc=$?
	if [ "$rc" = 124 ]; then
		echo timeout
	elif [ "$rc" != 0 ]; then
		echo error
	elif branch=$(jq -R -s -r "$IU_TEXT_DEF"' rtrimstr("\n") | if text then . else error end' "$dir/out" 2>/dev/null) &&
		git check-ref-format --branch "$branch" >/dev/null 2>&1; then
		echo "=$branch"
	else
		echo error
	fi
	rm -rf "$dir"
}

# iu_github_ssh_host <host>: true when an ssh host is GitHub: github.com,
# ssh.github.com, or an alias that "ssh -G" resolves to one of them. ssh -G
# reads the local configuration only (ISSUE_UPDATE_SSH_CONFIG adds -F <file>
# for tests); a failed ssh -G is not GitHub.
iu_github_ssh_host() {
	local host=$1 resolved
	case $host in github.com | ssh.github.com) return 0 ;; esac
	# A host that starts with "-" would be read as an ssh option.
	case $host in -* | '') return 1 ;; esac
	[[ $host =~ $IU_SEGMENT_RE ]] || return 1
	resolved=$(ssh ${ISSUE_UPDATE_SSH_CONFIG:+-F "$ISSUE_UPDATE_SSH_CONFIG"} -G "$host" 2>/dev/null </dev/null |
		awk '$1 == "hostname" { print tolower($2); exit }') || return 1
	case $resolved in github.com | ssh.github.com) return 0 ;; esac
	return 1
}

# iu_identity <url>: print owner/repo for a GitHub remote URL; return 1 when
# the URL gives no identity. Rules: spec "Store and record". GitHub names are
# not case-sensitive, so the identity is in lower case: O/R and o/r give one
# record and one --repo filter.
iu_identity() {
	local url=$1 rest host port path owner repo
	url=${url%/}
	url=${url%.git}
	case $url in
	'' | file://* | /* | .*) return 1 ;;
	https://*)
		rest=${url#https://}
		[[ $rest == */* ]] || return 1
		host=${rest%%/*}
		host=${host##*@}
		iu_split_port || return 1
		[ "$host" = github.com ] || return 1
		path=${rest#*/}
		;;
	ssh://*)
		rest=${url#ssh://}
		[[ $rest == */* ]] || return 1
		host=${rest%%/*}
		host=${host##*@}
		iu_split_port || return 1
		path=${rest#*/}
		iu_github_ssh_host "$host" || return 1
		;;
	*://*) return 1 ;;
	*:*)
		# scp form [user@]host:<owner>/<repo>; a "/" before the colon makes it a path.
		host=${url%%:*}
		[[ $host == */* ]] && return 1
		host=${host##*@}
		path=${url#*:}
		iu_github_ssh_host "$host" || return 1
		;;
	*) return 1 ;;
	esac
	[[ $path == */* ]] || return 1
	owner=${path%%/*}
	repo=${path#*/}
	[[ $owner =~ $IU_SEGMENT_RE && $repo =~ $IU_SEGMENT_RE ]] || return 1
	printf '%s/%s\n' "$owner" "$repo" | tr '[:upper:]' '[:lower:]'
}

# iu_split_port: split host[:port] in the caller's host into host and a
# numeric port; return 1 for a port that is not a number.
iu_split_port() {
	[[ $host == *:* ]] || return 0
	port=${host#*:}
	host=${host%%:*}
	[[ $port =~ ^[0-9]+$ ]]
}

# iu_origin_identity: owner/repo of the current folder's origin, from the raw
# remote.origin.url (git remote get-url would expand insteadOf).
iu_origin_identity() {
	iu_identity "$(git config --get remote.origin.url 2>/dev/null)"
}

# iu_stem <owner/repo> <issue> <merge>
iu_stem() {
	printf '%s__%s__%s__%s\n' "${1%%/*}" "${1#*/}" "$2" "${3:0:7}"
}

# iu_write_atomic <path> <content>: write through a temp file in the store and
# a rename, so a reader never sees a half-written record.
iu_write_atomic() {
	local tmp
	tmp=$(mktemp "$IU_DIR/.tmp.XXXXXX") || return 1
	if ! printf '%s\n' "$2" >"$tmp" || ! mv -f "$tmp" "$1"; then
		rm -f "$tmp"
		return 1
	fi
}

# iu_lock <stem>: take the record's lock, an flock(2) lock on <stem>.lock
# held by this shell on file descriptor 9. The kernel gives an flock to one
# open file at a time and drops it when the last descriptor of that open file
# closes, also when the holder is killed: a dead holder's lock is free at
# once, and two writers can never both hold it. bash has no flock and macOS
# has no flock(1), so perl takes the lock on the descriptor that this shell
# opened; it stays held after perl exits, because this shell still holds that
# open file. Children of the shell inherit descriptor 9, so a child that
# outlives the shell (an mv that has not renamed yet) keeps the record locked
# until it ends.
# The lock file is never deleted: with one inode for the record's whole life,
# every writer locks the same open file, and one wait of IU_LOCK_WAIT_SECONDS
# from the first attempt is the whole budget; then iu_lock returns 7. (A
# deleted lock file let a writer lock a new file while the old one was still
# held by a surviving child.) Lock files of cleared records stay in the store.
# The pid in the lock file is for the busy message only, not ownership.
# Release with iu_unlock.
iu_lock() {
	local lock=$IU_DIR/$1.lock rc
	exec 9>>"$lock" || return 1
	# shellcheck disable=SC2016 # perl variables
	perl -e 'use Fcntl qw(:flock); use Time::HiRes qw(time sleep);
		my ($wait, $poll) = @ARGV;
		open(my $fh, ">&=", 9) or exit 1;
		my $until = time + $wait;
		until (flock($fh, LOCK_EX | LOCK_NB)) { exit 7 if time >= $until; sleep $poll; }
		exit 0;' "$IU_LOCK_WAIT_SECONDS" "$IU_LOCK_POLL_SECONDS"
	rc=$?
	if [ "$rc" != 0 ]; then
		exec 9>&-
		[ "$rc" = 7 ] || return 1
		echo "issue-update: record $1 is busy (lock $lock held by pid $(cat "$lock" 2>/dev/null))" >&2
		return 7
	fi
	echo "$$" >"$lock"
	IU_HELD_LOCK=$lock
	trap iu_unlock EXIT
}

# iu_clear_record <stem> <reason>: with the record's lock held, append the
# cleared line (built from the record JSON on stdin) to cleared.jsonl and
# delete the record. Return 1 with a message on stderr when that fails.
# Shared by issue-update (clear, reconcile) and issues-landed.
iu_clear_record() {
	local record=$IU_DIR/$1.json line
	if ! line=$(jq -c --arg ref "$1" --arg reason "$2" --arg time "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
		'{time: $time, ref: $ref, repo, issue, merge, reason: $reason}'); then
		echo "issue-update: malformed record $record" >&2
		return 1
	fi
	# One write(2) with O_APPEND, so lines of two clears at once never interleave
	# (the form of bin/children note).
	# shellcheck disable=SC2016 # perl variables
	perl -e 'use Fcntl; my ($f, $r) = @ARGV; $r = "$r\n";
		sysopen(my $fh, $f, O_WRONLY | O_APPEND | O_CREAT, 0666) or die "issue-update: cannot open $f: $!\n";
		my $n = syswrite($fh, $r);
		defined $n && $n == length $r or die "issue-update: line not fully written to $f\n";' "$IU_DIR/cleared.jsonl" "$line" || return 1
	rm -f "$record" || {
		echo "issue-update: cannot delete $record" >&2
		return 1
	}
}

# iu_unlock: close descriptor 9. The lock ends when the last process that
# inherited it closes it too; the file stays.
iu_unlock() {
	[ -n "${IU_HELD_LOCK:-}" ] || return 0
	IU_HELD_LOCK=
	exec 9>&-
	return 0
}
