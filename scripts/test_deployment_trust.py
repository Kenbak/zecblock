"""Exercise the release verifier against real temporary Git ancestry."""
import copy
import importlib.util
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SPEC = importlib.util.spec_from_file_location(
    "verify_deployment", Path(__file__).with_name("verify-deployment.py")
)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class DeploymentTrustTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.previous = Path.cwd()
        os.chdir(self.temp.name)
        self.addCleanup(os.chdir, self.previous)
        self.git("init", "-b", "main")
        self.git("config", "user.email", "test@example.invalid")
        self.git("config", "user.name", "Deployment test")
        self.git("commit", "--allow-empty", "-m", "trusted")
        self.sha = self.git("rev-parse", "HEAD")
        self.git("update-ref", "refs/remotes/origin/main", self.sha)
        self.event = {"workflow_run": {
            "event": "push", "conclusion": "success", "head_branch": "main",
            "head_repository": {"full_name": "owner/repo"}, "head_sha": self.sha,
        }}

    def git(self, *args):
        return subprocess.check_output(["git", *args], stderr=subprocess.DEVNULL, text=True).strip()

    def test_accepts_trusted_main_commit(self):
        self.assertEqual(MODULE.verified_sha(self.event, "owner/repo"), self.sha)

    def test_rejects_untrusted_source_before_checking_git(self):
        for field, value in [
            ("event", "pull_request"), ("event", "workflow_dispatch"),
            ("conclusion", "failure"), ("head_branch", "feature"),
            ("head_repository", {"full_name": "fork/repo"}),
            ("head_repository", None), ("head_sha", "not-a-commit"),
        ]:
            with self.subTest(field=field, value=value):
                event = copy.deepcopy(self.event)
                event["workflow_run"][field] = value
                with self.assertRaises(ValueError):
                    MODULE.verified_sha(event, "owner/repo")

    def test_rejects_missing_payload(self):
        with self.assertRaises(ValueError):
            MODULE.verified_sha({}, "owner/repo")

    def test_rejects_commit_outside_main(self):
        self.git("checkout", "-b", "unmerged")
        self.git("commit", "--allow-empty", "-m", "unmerged")
        self.event["workflow_run"]["head_sha"] = self.git("rev-parse", "HEAD")
        with self.assertRaises(subprocess.CalledProcessError):
            MODULE.verified_sha(self.event, "owner/repo")

    def test_accepts_tested_ancestor_after_main_advances(self):
        self.git("commit", "--allow-empty", "-m", "later main")
        self.git("update-ref", "refs/remotes/origin/main", "HEAD")
        self.assertEqual(MODULE.verified_sha(self.event, "owner/repo"), self.sha)


class DeployDecisionTests(unittest.TestCase):
    """CI runs on main finish out of order; deploys must only move forward."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.previous = Path.cwd()
        os.chdir(self.temp.name)
        self.addCleanup(os.chdir, self.previous)
        self.git("init", "-b", "main")
        self.git("config", "user.email", "test@example.invalid")
        self.git("config", "user.name", "Deployment test")
        self.a = self.commit("server/api.js", "a")
        self.b = self.commit("server/api.js", "b")
        self.c = self.commit("server/api.js", "c")

    def git(self, *args):
        return subprocess.check_output(["git", *args], stderr=subprocess.DEVNULL, text=True).strip()

    def commit(self, path, content):
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        Path(path).write_text(content)
        self.git("add", path)
        self.git("commit", "-m", f"{path}={content}")
        return self.git("rev-parse", "HEAD")

    def test_skips_a_late_completion_for_an_older_commit(self):
        # C deployed first because its CI finished first; B's CI finishes later.
        deploy, reason = MODULE.deploy_decision(self.b, self.c)
        self.assertFalse(deploy)
        self.assertIn("already contains", reason)

    def test_skips_any_ancestor_not_only_the_parent(self):
        self.assertFalse(MODULE.deploy_decision(self.a, self.c)[0])

    def test_deploys_a_newer_commit_with_api_changes(self):
        self.assertTrue(MODULE.deploy_decision(self.c, self.a)[0])

    def test_skips_a_newer_commit_without_api_changes(self):
        docs = self.commit("app/page.tsx", "frontend only")
        deploy, reason = MODULE.deploy_decision(docs, self.c)
        self.assertFalse(deploy)
        self.assertIn("No server/lib/package changes", reason)

    def test_counts_root_lockfile_and_lib_as_api_changes(self):
        for path in ("package-lock.json", "package.json", "lib/shared.js"):
            with self.subTest(path=path):
                newer = self.commit(path, path)
                self.assertTrue(MODULE.deploy_decision(newer, self.c)[0])
                self.c = newer

    def test_does_nothing_when_already_live(self):
        self.assertFalse(MODULE.deploy_decision(self.c, self.c)[0])

    def test_deploys_when_the_live_commit_is_not_in_history(self):
        deploy, reason = MODULE.deploy_decision(self.c, "f" * 40)
        self.assertTrue(deploy)
        self.assertIn("not reachable", reason)

    def test_deploys_main_over_a_live_commit_from_another_line(self):
        self.git("checkout", "-q", "-b", "hotfix", self.a)
        hotfix = self.commit("server/api.js", "hotfix")
        self.assertTrue(MODULE.deploy_decision(self.c, hotfix)[0])

    def test_rejects_malformed_commits(self):
        for new, prev in [("main", self.c), (self.c, ""), (self.c.upper(), self.a)]:
            with self.subTest(new=new, prev=prev), self.assertRaises(ValueError):
                MODULE.deploy_decision(new, prev)

    def test_a_failed_comparison_fails_instead_of_skipping(self):
        # The old inline step ended in `|| true`, so a git error read as "no changes".
        with self.assertRaises(subprocess.CalledProcessError):
            MODULE.deploy_decision("e" * 40, self.c)

    def test_decide_writes_the_step_output(self):
        output = Path(self.temp.name) / "github_output"
        old = os.environ.get("GITHUB_OUTPUT")
        os.environ["GITHUB_OUTPUT"] = str(output)
        self.addCleanup(lambda: os.environ.pop("GITHUB_OUTPUT") if old is None
                        else os.environ.__setitem__("GITHUB_OUTPUT", old))
        MODULE.decide_main(self.b, [f"mainnet-primary={self.c}"])
        MODULE.decide_main(self.c, [f"mainnet-primary={self.a}", f"testnet={self.c}"])
        self.assertEqual(output.read_text(), 'deploy=false\ntargets=[]\n'
                         'deploy=true\ntargets=["mainnet-primary"]\n')

    def test_a_rerun_reaches_the_host_a_failed_rollout_left_behind(self):
        heads = [f"mainnet-primary={self.c}", f"mainnet-standby={self.c}", f"testnet={self.a}"]
        self.assertEqual(MODULE.select_targets(self.c, heads), ["testnet"])

    def test_each_host_moves_forward_only(self):
        heads = [f"mainnet-primary={self.a}", f"testnet={self.c}"]
        self.assertEqual(MODULE.select_targets(self.b, heads), ["mainnet-primary"])

    def test_an_unreadable_host_is_attempted_not_skipped(self):
        heads = [f"mainnet-primary={self.c}", "testnet="]
        self.assertEqual(MODULE.select_targets(self.c, heads), ["testnet"])

    def test_rejects_missing_or_malformed_targets(self):
        for heads in ([], ["testnet"], [f"={self.c}"], ["testnet=main"]):
            with self.subTest(heads=heads), self.assertRaises(ValueError):
                MODULE.select_targets(self.c, heads)


@unittest.skipUnless(sys.platform.startswith("linux"), "host.sh targets Linux (GNU stat)")
class HostForwardOnlyTests(unittest.TestCase):
    """host.sh refuses to move a live checkout backwards unless asked to."""

    HOST = Path(__file__).resolve().parent.parent / "server/deploy/release/host.sh"

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.origin, self.checkout = root / "origin.git", root / "checkout"
        self.run_git(root, "init", "-q", "--bare", "-b", "main", str(self.origin))
        self.run_git(root, "clone", "-q", str(self.origin), str(self.checkout))
        for key, value in (("user.email", "test@example.invalid"), ("user.name", "Host test")):
            self.run_git(self.checkout, "config", key, value)
        self.older = self.commit("older")
        self.newer = self.commit("newer")
        self.run_git(self.checkout, "push", "-q", "origin", "HEAD:main")
        # A real host checkout always has both installs; host.sh's ownership
        # check fails closed without them.
        for modules in ("node_modules", "server/api/node_modules"):
            (self.checkout / modules).mkdir(parents=True)

    @staticmethod
    def run_git(cwd, *args):
        return subprocess.check_output(["git", *args], cwd=cwd, text=True).strip()

    def commit(self, message):
        self.run_git(self.checkout, "commit", "-q", "--allow-empty", "-m", message)
        return self.run_git(self.checkout, "rev-parse", "HEAD")

    def deploy(self, sha, **extra):
        env = {**os.environ, "CHECKOUT": str(self.checkout), "NETWORK": "mainnet",
               "ROLE": "serving", "SERVICE": "none", **extra}
        return subprocess.run(["bash", str(self.HOST), "deploy", sha], env=env,
                              capture_output=True, text=True, timeout=60)

    def test_skips_an_older_commit_and_leaves_the_checkout_alone(self):
        result = self.deploy(self.older)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("skipping older release", result.stdout)
        self.assertEqual(self.run_git(self.checkout, "rev-parse", "HEAD"), self.newer)
        self.assertFalse((self.checkout / ".previous-deploy-sha").exists())

    def test_allow_rollback_proceeds_past_the_guard(self):
        # Past the guard the real install runs; it fails here without npm
        # dependencies, but it must have recorded the rollback attempt first.
        result = self.deploy(self.older, ALLOW_ROLLBACK="1")
        self.assertNotIn("skipping older release", result.stdout)
        marker = self.checkout / ".previous-deploy-sha"
        self.assertTrue(marker.exists(), result.stdout + result.stderr)
        self.assertEqual(marker.read_text().strip(), self.newer)


if __name__ == "__main__":
    unittest.main()

