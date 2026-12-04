#!/bin/sh
set -eu
auth=$(printf 'x-access-token:%s' "$GH_TOKEN" | base64 -w0)
echo "::add-mask::$auth"
git -c "http.https://github.com/.extraheader=AUTHORIZATION: basic $auth" \
	fetch --no-tags --unshallow origin '+refs/heads/main:refs/remotes/origin/main' ${BASE_SHA:+"$BASE_SHA"}
