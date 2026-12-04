# Issue Tracker: GitHub

Issues and PRDs live in GitHub Issues on the repository's configured remote. Confirm the target when multiple remotes make ownership ambiguous. Read with `gh issue view <number> --comments` and `gh issue list`. Reading does not authorize creating, commenting on, relabeling or closing an issue.

Tracker writes need authorization from the current request or an explicitly invoked workflow that includes publication. An incidental reference in a skill is not permission. Prepare the exact title, body and labels locally first, and pass multiline text through a body file. Tracker authorization covers only the tracker: not commits, pushes, PRs, merges, releases, deployments, remote SQL, live data or a local database reset.

Triage labels use the canonical role names as written: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human` and `wontfix`.
