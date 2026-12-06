Recorded from a real vta-service 0.97.0 (live check of PR #1749, 2026-12-06), trimmed (two pending removals, one former
key). `get-config-stale-store.json`: `get` with `source: "config"` still returns removals from an earlier stored list.
`set-alreadySet-caller.json`: `alreadySet` whose `details.current` is the caller's own DID (no list stored, several admins).
