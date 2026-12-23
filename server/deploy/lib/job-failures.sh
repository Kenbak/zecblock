#!/usr/bin/env bash
# Scheduled jobs that keep failing. Some fail for a run and recover, so a job
# counts only once it has been failing at every look for the grace period.

# list_failed_jobs: one failed timer-driven unit per line; "~unit" while a unit
# is running, because systemd clears the last result when a run starts.
list_failed_jobs() {
  local timer unit state result
  for timer in "${JOB_UNIT_DIR:-/etc/systemd/system}"/{cipherscan,zecblock}-*.timer; do
    [[ -e "${timer}" ]] || continue
    timer="$(basename "${timer}")"
    # Templates have no state of their own. The ops check would count itself.
    [[ "${timer}" == *@.timer || "${timer}" == cipherscan-ops-health.timer ]] && continue
    [[ "$(systemctl is-enabled "${timer}" 2>/dev/null)" == enabled ]] || continue
    unit="$(systemctl show -p Unit --value "${timer}" 2>/dev/null)"
    [[ -n "${unit}" ]] || continue
    state="$(systemctl show -p ActiveState --value "${unit}" 2>/dev/null)"
    result="$(systemctl show -p Result --value "${unit}" 2>/dev/null)"
    if [[ "${state}" == activating ]]; then echo "~${unit}"
    elif [[ "${state}" == failed || "${result}" != success ]]; then echo "${unit}"; fi
  done
}

# assess_job_failures <state file> <now> <grace minutes>: reads list_failed_jobs
# on stdin, remembers when each failure was first seen, prints "unit|minutes"
# for the ones past the grace period.
assess_job_failures() {
  local file="$1" now="$2" grace="$3" unit since line
  [[ -f "${file}" ]] || : > "${file}"
  : > "${file}.tmp"
  while read -r line; do
    [[ -n "${line}" ]] || continue
    unit="${line#\~}"
    since="$(awk -v unit="${unit}" '$1 == unit && $2 ~ /^[0-9]+$/ { print $2; exit }' "${file}")"
    # A running unit keeps an earlier failure on record but does not start one.
    if [[ "${line}" == "~"* && -z "${since}" ]]; then continue; fi
    since="${since:-${now}}"
    echo "${unit} ${since}" >> "${file}.tmp"
    if (( now - since >= grace * 60 )); then echo "${unit}|$(( (now - since) / 60 ))"; fi
  done
  mv -f "${file}.tmp" "${file}"
}
