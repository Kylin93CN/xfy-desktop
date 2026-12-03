"""Select reachable package sources and build the Windows app from source."""

import argparse
from concurrent.futures import ThreadPoolExecutor
import os
import shutil
import subprocess
import sys


RUSTUP_MIRROR = "https://mirrors.tuna.tsinghua.edu.cn/rustup"
PROBES = {
    "pip": (
        "https://pypi.org/simple/fastapi/",
        "https://pypi.tuna.tsinghua.edu.cn/simple/fastapi/",
        ("PIP_INDEX_URL", "PIP_EXTRA_INDEX_URL", "PIP_NO_INDEX"),
    ),
    "npm": (
        "https://registry.npmjs.org/react/-/react-19.2.0.tgz",
        "https://registry.npmmirror.com/react/-/react-19.2.0.tgz",
        ("NPM_CONFIG_REGISTRY", "NPM_CONFIG_OFFLINE"),
    ),
    "Cargo": (
        "https://index.crates.io/config.json",
        "https://rsproxy.cn/index/config.json",
        ("CARGO_REGISTRIES_CRATES_IO_INDEX", "CARGO_NET_OFFLINE"),
    ),
    "rustup": (
        "https://static.rust-lang.org/dist/channel-rust-stable.toml.sha256",
        f"{RUSTUP_MIRROR}/dist/channel-rust-stable.toml.sha256",
        ("RUSTUP_DIST_SERVER", "RUSTUP_UPDATE_ROOT"),
    ),
}

SOURCE_LABELS = {
    "china": "China mirror",
    "official": "official endpoint reachable",
    "configured": "existing tool configuration",
    "unavailable": "neither endpoint responded; trying tool configuration and cache",
}


def reachable(curl, url):
    try:
        result = subprocess.run(
            [curl, "-q", "--head", "--fail", "--location", "--silent",
             "--connect-timeout", "2", "--max-time", "4", "--proto-redir", "=https", url],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=5,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return False
    return result.returncode == 0


def select_sources(mode, env):
    if mode == "china":
        return dict.fromkeys(PROBES, "china")
    if mode == "official":
        return dict.fromkeys(PROBES, "configured")

    curl = shutil.which("curl.exe")
    if curl is None:
        print("curl.exe unavailable; using existing tool configuration.", flush=True)
        return dict.fromkeys(PROBES, "configured")

    configured_keys = {key.upper() for key, value in env.items() if value}

    def select(probe):
        official, mirror, overrides = probe
        if configured_keys.intersection(overrides):
            return "configured"
        if reachable(curl, official):
            return "official"
        if reachable(curl, mirror):
            return "china"
        return "unavailable"

    print("Checking package sources (pip, npm, Cargo and rustup)...", flush=True)
    with ThreadPoolExecutor(max_workers=len(PROBES)) as executor:
        return dict(zip(PROBES, executor.map(select, PROBES.values())))


def install(mode):
    env = os.environ.copy()
    sources = select_sources(mode, env)
    for tool, source in sources.items():
        print(f"{tool}: {SOURCE_LABELS[source]}", flush=True)

    if sources["pip"] == "china":
        env["PIP_INDEX_URL"] = "https://pypi.tuna.tsinghua.edu.cn/simple/"
    if sources["npm"] == "china":
        env["NPM_CONFIG_REGISTRY"] = "https://registry.npmmirror.com/"
        env["NPM_CONFIG_REPLACE_REGISTRY_HOST"] = "npmjs"
    if sources["rustup"] == "china":
        env["RUSTUP_DIST_SERVER"] = RUSTUP_MIRROR
        env["RUSTUP_UPDATE_ROOT"] = f"{RUSTUP_MIRROR}/rustup"

    requirements = "requirements.txt" if sys.maxsize > 2147483647 else "requirements-core.txt"
    npm = [env.get("COMSPEC", "cmd.exe"), "/d", "/c", "npm.cmd"]
    cargo = ["cargo.exe"]
    if sources["Cargo"] == "china":
        cargo += ["--config", "scripts/cargo-mirror-cn.toml"]
    stages = [
        ("Installing Python dependencies", [sys.executable, "-m", "pip", "install",
         "--disable-pip-version-check", "-r", requirements]),
        ("Installing npm dependencies", [*npm, "ci", "--no-audit", "--no-fund"]),
        ("Building the interface", [*npm, "run", "build"]),
        ("Building the desktop executable", [*cargo, "build", "--locked", "--manifest-path",
         "apps/desktop/src-tauri/Cargo.toml"]),
    ]
    for index, (label, command) in enumerate(stages, start=1):
        print(f"[{index}/{len(stages)}] {label}", flush=True)
        try:
            exit_code = subprocess.run(command, env=env, check=False).returncode
        except OSError as error:
            print(f"Could not start {command[0]}: {error}", file=sys.stderr)
            return 1
        if exit_code:
            print(f"{label} failed (exit {exit_code}). See the error above. "
                  "For download errors, try setup.cmd --china or setup.cmd --official.", file=sys.stderr)
            return exit_code

    print("Setup complete. Run start.cmd to open Xiaofeiyu Desktop.", flush=True)
    return 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.set_defaults(mode="auto")
    modes = parser.add_mutually_exclusive_group()
    for flag in ("--auto", "--china", "--official"):
        modes.add_argument(flag, dest="mode", action="store_const", const=flag[2:])
    raise SystemExit(install(parser.parse_args([arg.lower() for arg in sys.argv[1:]]).mode))
