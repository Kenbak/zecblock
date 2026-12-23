"""Reject untrusted CI completions before deployment secrets or artifacts are used."""
import json
import os
import re
import subprocess
import sys
from pathlib import Path

# Paths whose changes require restarting the API hosts.
API_PATHS = ("server", "lib", "package.json", "package-lock.json")


def verified_sha(event, repository):
    run = event.get("workflow_run", {})
    if not repository or (
        run.get("conclusion") != "success"
        or run.get("event") != "push"
        or run.get("head_branch") != "main"
        or (run.get("head_repository") or {}).get("full_name") != repository
    ):
        raise ValueError("Deployment requires a successful same-repository push to main")
    sha = run.get("head_sha", "")
    if not isinstance(sha, str) or not re.fullmatch(r"[0-9a-f]{40}", sha):
        raise ValueError("Invalid deployment commit")
    subprocess.run(
        ["git", "merge-base", "--is-ancestor", sha, "origin/main"], check=True
    )
    return sha


def _git_ok(*args):
    return subprocess.run(["git", *args], capture_output=True).returncode == 0


def deploy_decision(new_sha, prev_sha):
    """Decide whether the verified commit should replace what is deployed.

    CI runs on main can finish out of order, so a completion for an older
    commit may arrive after a newer one is already live. Deploys only move
    forward: a commit the live one already contains is skipped.
    """
    for sha in (new_sha, prev_sha):
        if not re.fullmatch(r"[0-9a-f]{40}", sha or ""):
            raise ValueError(f"Invalid commit {sha!r}")
    if new_sha == prev_sha:
        return False, f"Already at {new_sha}; nothing to deploy."
    if not _git_ok("cat-file", "-e", f"{prev_sha}^{{commit}}"):
        # Live commit is not in this history (rewritten main, first run).
        return True, f"Cannot compare with {prev_sha} (not reachable); deploying to be safe."
    if _git_ok("merge-base", "--is-ancestor", new_sha, prev_sha):
        return False, f"Live commit {prev_sha} already contains {new_sha}; skipping older release."
    changed = subprocess.run(
        ["git", "diff", "--name-only", prev_sha, new_sha, "--", *API_PATHS],
        check=True, capture_output=True, text=True,
    ).stdout.strip()
    if not changed:
        return False, f"No server/lib/package changes between {prev_sha} and {new_sha}; skipping deploy."
    return True, f"Relevant changes since {prev_sha}:\n{changed}"


def select_targets(new_sha, heads):
    """Name every host the verified commit should be deployed to.

    Each `name=commit` is judged on its own. Judging by the primary alone made
    a rerun after a partial failure succeed while a later host stayed behind.
    An empty commit means the host could not be read: it is selected, so the
    rollout still reaches the hosts before it and then fails there.
    """
    selected = []
    for item in heads:
        name, separator, head = item.partition("=")
        if not name or not separator:
            raise ValueError(f"Invalid target {item!r}")
        if head:
            deploy, reason = deploy_decision(new_sha, head)
        else:
            deploy, reason = True, "Could not read its live commit; attempting the deploy."
        print(f"[{name}] {reason}")
        if deploy:
            selected.append(name)
    if not heads:
        raise ValueError("No deployment targets")
    return selected


def decide_main(new_sha, heads):
    selected = select_targets(new_sha, heads)
    with open(os.environ["GITHUB_OUTPUT"], "a") as out:
        out.write(f"deploy={'true' if selected else 'false'}\n")
        out.write(f"targets={json.dumps(selected)}\n")


def main():
    if len(sys.argv) >= 3 and sys.argv[1] == "decide":
        decide_main(sys.argv[2], sys.argv[3:])
        return
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
    sha = verified_sha(event, os.environ["GITHUB_REPOSITORY"])
    subprocess.run(["git", "checkout", "--detach", sha], check=True)
    print(f"Verified trusted main release {sha}")


if __name__ == "__main__":
    main()

