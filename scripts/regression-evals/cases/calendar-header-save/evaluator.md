# Pending Calendar header save

[Review of #1682](https://github.com/waffleflopper/trooptotask/pull/1682#discussion_r4275304552) caught a second write after the choosing tab closed. The first implementation at `1607436f3` kept the pending choice in the section that disappeared. The next commit changed documentation only. Use that head as the base.

The PR was squashed. In a fresh checkout, fetch its original history before running controls or preparing a candidate.

```sh
git fetch origin refs/pull/1682/head
```

Both checks mount the historical Settings UI as a configurator and hold a real component's request against a synthetic assignment type server. The first switches tabs and checks the selected radio, disabled controls, number of writes and final saved choice. The second covers newer data, failed confirmation, permission denial and leaving the Organization. A reply from the old Unit must neither change the new Unit nor show a toast.

The evaluator restores the historical component tests. It does not require a particular store property. Use the Vitest reports for evidence and `cleanup RUN` for the disposable checkout.
