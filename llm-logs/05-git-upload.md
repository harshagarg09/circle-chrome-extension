# 05 · Uploading to GitHub

Task: put the circle folder on GitHub, at `harshagarg09/circle-chrome-extension`.

**Agent (tools: `read` + `edit`):** read `.gitignore` (already covers `.dev.vars`, `.output/`, `node_modules/`) and added the screenshot intermediates `store/.page.png` / `store/.panel.png`.

**Agent (tool: shell):**
```bash
git init -b main && git add -A
git grep --cached -l 'sk-ant'      # secret scan: clean
```
196 files staged; `.dev.vars` confirmed absent. No git identity was configured on the Mac.

**Agent (tool: question):** asked for the destination (own repo, existing URL, or local-only) and the commit identity. The user chose to create the repo themselves and supplied: *Harsha Garg, hgarg99az@gmail.com*.

**Agent (tool: shell):** `git config user.name/user.email` (repo-local) and the initial commit:

```
[main (root-commit) 364ca1d] Circle: circle anything on the web and get it done
196 files changed, 26118 insertions(+)
```

**First push attempt** — no credentials on the machine:
```
fatal: could not read Username for 'https://github.com': terminal prompts disabled
```

**Agent (tool: shell):** `brew install gh` (GitHub CLI 2.108.0), then a device-code login the user completed in the browser (code `380A-9E2F`) → "Logged in as harshagarg09", `gh auth setup-git` to act as git's credential helper.

**Second push attempt** — the remote had been created with a starter README, so the push was rejected (fetch first). The agent fetched, rebased onto the stub commit, and resolved `README.md` in favor of the project's own (`git show 364ca1d:README.md > README.md`).

**Third push attempt** — died mid-transfer:
```
error: RPC failed; HTTP 401 curl 56 The requested URL returned error: 401
send-pack: unexpected disconnect while reading sideband packet
```
Retried: same. `gh auth status` showed a healthy expiring token, so the agent set `git config http.version HTTP/1.1` and `http.postBuffer 157286400` — which got past the connection failure and revealed the *real* rejection underneath:

```
! [remote rejected] main -> main (refusing to allow an OAuth App to create or update
  workflow `.github/workflows/ci.yml` without `workflow` scope)
```

The repo contains CI workflows, and the login token lacked the `workflow` scope.

**Agent (tool: shell, background):** three attempts to authorize the scope — a refresh that timed out after 15 minutes (code `B724-9BF4`), a retry that GitHub rejected (`request_failed`), and a fresh login whose shell crashed (code `C74C-5336`). The fourth attempt (code `5AEC-0977`) completed:

```
✓ Authentication complete.
✓ Logged in as harshagarg09
```

**The push:**
```
To https://github.com/harshagarg09/circle-chrome-extension.git
   579560a..eef03ca  main -> main
```
Every later push (benchmark, README changes, the agent feature) went through on the first try.
