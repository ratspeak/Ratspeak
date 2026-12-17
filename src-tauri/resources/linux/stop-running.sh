#!/bin/sh
# Stops Ratspeak before its files change: a running Ratspeak 1.x would otherwise
# answer 2.x's single-instance launch. Only /usr/bin/ratspeak is touched; an
# AppImage or a build runs elsewhere. Ratspeak Core's package stops its own.
# deb: preinst, prerm. rpm: %pre, %preun, where 1 means an install or an upgrade
# whose new files are already in place.
[ "$1" = 1 ] && exit 0

pids_of() {
    for proc in /proc/[0-9]*; do
        # ratspeakd is non-dumpable, so its exe link needs CAP_SYS_PTRACE (absent in
        # containers); its argv[0] is the absolute path it was started from.
        exe="$(readlink "$proc/exe" 2>/dev/null)" ||
            exe="$(tr '\000' '\n' <"$proc/cmdline" 2>/dev/null | head -n 1)" || continue
        for name in "$@"; do
            case "$exe" in
                "/usr/bin/$name" | "/usr/bin/$name (deleted)") echo "${proc#/proc/}" ;;
            esac
        done
    done
}

stop() {
    pids="$(pids_of "$@")"
    [ -n "$pids" ] || return 0
    # shellcheck disable=SC2086 # one PID per word
    kill -TERM $pids 2>/dev/null
    tries=0
    while [ "$tries" -lt 20 ]; do
        pids="$(pids_of "$@")"
        [ -n "$pids" ] || return 0
        sleep 0.5
        tries=$((tries + 1))
    done
    # shellcheck disable=SC2086
    kill -KILL $pids 2>/dev/null
    return 0
}

stop ratspeak
exit 0
