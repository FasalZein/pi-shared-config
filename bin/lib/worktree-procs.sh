# shellcheck shell=bash
# worktree-procs.sh: shared process classification for worktrees-landed and
# worktrees-idle. Source it; it defines functions only.
#
# A "service" process belongs to a per-worktree devenv process tree (for
# example the test Postgres from devenv.nix, data in .devenv/state):
#   - it has a file (or its cwd) under <worktree>/.devenv/, or
#   - it is an ancestor of such a process and its command line contains
#     "devenv" (the devenv daemon and the devenv-processes-* wrapper), or
#   - it descends from a service process (for example the session guardian).
# Every other process with its cwd or an open file inside the worktree is
# "other": the worktree is in use. A process outside the service tree with an
# established connection to a service process (TCP, or a Unix socket) is
# "other" too: tests reach the worktree Postgres over localhost TCP and hold
# no file in the worktree. Only connections to the service count: to a TCP port
# it listens on, or to a Unix socket it bound to a path. Its own outgoing
# connections and its stdio socketpairs (to the process that started it) do
# not, nor do connections inside the service tree.
# Limitation: `devenv up` run in the foreground from a `devenv shell` makes
# that shell part of the service tree. Revisit if worktrees are reported idle
# while a devenv shell is open in them.

# wt_snapshot: take one lsof and one ps snapshot for all later classify calls.
# WT_LSOF: "pid<TAB>path". WT_CONN: "pid<TAB>tcp<TAB>local<TAB>remote" per
# established TCP connection, "pid<TAB>listen<TAB>port" per listening TCP
# socket, "pid<TAB>unix<TAB>socket<TAB>name" per Unix socket (macOS lsof: a
# client's name is "->" and the server's accepted socket, whose name is the
# bound path).
# WT_SNAP_FAIL: empty when lsof succeeded with output, else why it failed. A
# failed lsof hides every process, so wt_classify then reports every worktree
# as in use (finding 3 of the worktree-removal-verify skill).
wt_snapshot() {
  local raw rc
  raw=$(lsof -nP -FpftdnT 2>/dev/null); rc=$?
  WT_SNAP_FAIL=''
  if [ $rc -ne 0 ]; then WT_SNAP_FAIL="lsof failed (exit $rc)"
  elif [ -z "$raw" ]; then WT_SNAP_FAIL="lsof printed nothing"; fi
  WT_LSOF=$(printf '%s\n' "$raw" | awk '/^p/{p=substr($0,2)} /^n\//{print p"\t"substr($0,2)}')
  WT_CONN=$(printf '%s\n' "$raw" | awk '
    /^p/{p=substr($0,2)} /^f/{t=""; d=""; n=""}
    /^t/{t=substr($0,2)} /^d/{d=substr($0,2)}
    /^n/{n=substr($0,2); if (t=="unix" && d!="") print p"\tunix\t"d"\t"n}
    /^TST=ESTABLISHED$/ && (t=="IPv4" || t=="IPv6") && (i=index(n,"->")) {
      print p"\ttcp\t"substr(n,1,i-1)"\t"substr(n,i+2)
    }
    /^TST=LISTEN$/ && (t=="IPv4" || t=="IPv6") { sub(/.*:/, "", n); print p"\tlisten\t"n }')
  WT_PS=$(ps -axo pid=,ppid=,command= | awk '{pid=$1; ppid=$2; $1=""; $2=""; sub(/^ +/,""); print pid"\t"ppid"\t"$0}')
}

# wt_classify <worktree-path>: print "services<TAB>N" (N = processes holding
# files under .devenv), then one "other<TAB>pid<TAB>command" line per process
# outside the service tree that uses the worktree or is a client of a service.
# After a failed snapshot: "services<TAB>0" and "other<TAB>0<TAB><why>".
wt_classify() {
  local wt
  if [ -n "${WT_SNAP_FAIL:-}" ]; then printf 'services\t0\nother\t0\t%s\n' "$WT_SNAP_FAIL"; return 0; fi
  wt=$(cd "$1" 2>/dev/null && pwd -P) || wt=$1
  awk -F'\t' -v wt="$wt" '
    FNR==1 { f++ }
    f==1 { if ($1 != "") { ppid[$1]=$2; cmd[$1]=$3 }; next }
    f==3 { if ($1 != "") { nc++; cp[nc]=$1; ck[nc]=$2; ca[nc]=$3; cb[nc]=$4 }; next }
    {
      pid=$1; path=$2
      if (path==wt || index(path, wt "/")==1) {
        inside[pid]=1
        if (path==wt "/.devenv" || index(path, wt "/.devenv/")==1) hold[pid]=1
      }
    }
    END {
      for (p in hold) {
        svc[p]=1; q=ppid[p]
        while (q > 1 && (q in cmd) && cmd[q] ~ /devenv/ && !(q in svc)) { svc[q]=1; q=ppid[q] }
      }
      do {
        changed=0
        for (p in ppid) if (!(p in svc) && (ppid[p] in svc)) { svc[p]=1; changed=1 }
      } while (changed)
      # want: the key a peer socket of a service socket carries.
      for (i=1; i<=nc; i++) if (ck[i]=="listen" && (cp[i] in svc)) port[ca[i]]=1
      for (i=1; i<=nc; i++) if (cp[i] in svc) {
        lp=ca[i]; sub(/.*:/, "", lp)
        if (ck[i]=="tcp" && (lp in port)) want["tcp\t" cb[i] "\t" ca[i]]=1
        if (ck[i]=="unix" && index(cb[i], "/")==1) want["unix\t->" ca[i]]=1
      }
      for (i=1; i<=nc; i++) if (!(cp[i] in svc)) {
        if (ck[i]=="tcp" && (("tcp\t" ca[i] "\t" cb[i]) in want)) inside[cp[i]]=1
        if (ck[i]=="unix" && (("unix\t" cb[i]) in want)) inside[cp[i]]=1
      }
      n=0; for (p in hold) n++
      print "services\t" n
      for (p in inside) if (!(p in svc)) print "other\t" p "\t" cmd[p]
    }' <(printf '%s\n' "$WT_PS") <(printf '%s\n' "$WT_LSOF") <(printf '%s\n' "$WT_CONN")
}
