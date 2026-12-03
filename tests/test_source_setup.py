import importlib.util
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "setup-source.py"
SPEC = importlib.util.spec_from_file_location("source_setup", SCRIPT)
setup = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(setup)


class SourceSetupTests(unittest.TestCase):
    def test_auto_preserves_overrides_and_falls_back_per_tool(self):
        reachable = {
            setup.PROBES["npm"][1],
            setup.PROBES["Cargo"][0],
        }
        with (
            patch.object(setup.shutil, "which", return_value="curl.exe"),
            patch.object(setup, "reachable", side_effect=lambda curl, url: url in reachable) as probe,
        ):
            sources = setup.select_sources("auto", {"pip_index_url": "configured"})

        self.assertEqual(sources, {
            "pip": "configured", "npm": "china", "Cargo": "official", "rustup": "unavailable",
        })
        self.assertEqual({call.args[1] for call in probe.call_args_list}, {
            *setup.PROBES["npm"][:2], setup.PROBES["Cargo"][0], *setup.PROBES["rustup"][:2],
        })

    def test_explicit_modes_skip_network(self):
        with patch.object(setup.shutil, "which") as curl:
            self.assertEqual(setup.select_sources("china", {}), dict.fromkeys(setup.PROBES, "china"))
            self.assertEqual(setup.select_sources("official", {}), dict.fromkeys(setup.PROBES, "configured"))
        curl.assert_not_called()

    def test_mirrors_apply_only_to_selected_tools(self):
        sources = {"pip": "configured", "npm": "china", "Cargo": "china", "rustup": "official"}
        with (
            patch.dict(setup.os.environ, {"PIP_INDEX_URL": "configured"}, clear=True),
            patch.object(setup, "select_sources", return_value=sources),
            patch.object(setup.subprocess, "run", return_value=subprocess.CompletedProcess([], 0)) as run,
        ):
            self.assertEqual(setup.install("auto"), 0)
            self.assertNotIn("NPM_CONFIG_REGISTRY", setup.os.environ)

        pip, npm, frontend, cargo = run.call_args_list
        self.assertIn("install", pip.args[0])
        self.assertEqual(pip.kwargs["env"]["PIP_INDEX_URL"], "configured")
        self.assertEqual(npm.args[0][-3:], ["ci", "--no-audit", "--no-fund"])
        self.assertEqual(npm.kwargs["env"]["NPM_CONFIG_REGISTRY"], "https://registry.npmmirror.com/")
        self.assertEqual(frontend.args[0][-2:], ["run", "build"])
        self.assertIn("scripts/cargo-mirror-cn.toml", cargo.args[0])
        self.assertIn("--locked", cargo.args[0])
        self.assertNotIn("RUSTUP_DIST_SERVER", cargo.kwargs["env"])

    def test_install_failure_stops_and_returns_the_tool_exit_code(self):
        with patch.object(setup.subprocess, "run",
                          return_value=subprocess.CompletedProcess([], 7)) as run:
            self.assertEqual(setup.install("official"), 7)
        run.assert_called_once()
