#!/usr/bin/env bash
# Runs each "Name=command" argument at the same time and prints each log after all finish.
# The checks are mostly single-threaded, and a hosted runner has two cores, so running them
# one after another leaves a core idle for most of the job.
set -u
logs=$(mktemp -d)
names=()
pids=()
for check in "$@"; do
	names+=("${check%%=*}")
	bash -c "${check#*=}" >"$logs/${#pids[@]}.log" 2>&1 &
	pids+=($!)
done
failed=()
for i in "${!pids[@]}"; do
	if wait "${pids[$i]}"; then
		echo "::group::${names[$i]} passed"
		cat "$logs/$i.log"
		echo "::endgroup::"
	else
		failed+=("${names[$i]}")
		echo "::error::${names[$i]} failed"
		cat "$logs/$i.log"
	fi
done
[ ${#failed[@]} -eq 0 ] || { echo "Failed: ${failed[*]}"; exit 1; }
