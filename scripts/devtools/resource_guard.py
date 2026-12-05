#!/usr/bin/env python3
"""Fail closed before creating test containers in the shared rootless user slice."""

import argparse
import os
from pathlib import Path

MIB = 1024 * 1024
# Hard limits of the runner and Compose services, plus reserve for Docker/staging.
RUNNER_PIDS = 192
RUNNER_MIB = 1536
INFRA_PIDS = 48 + 32 + 24
INFRA_MIB = 256 + 256 + 96
RESERVE_PIDS = 96
RESERVE_MIB = 512


def budget(mode):
    if mode == "build":
        return (384 + RESERVE_PIDS, (3072 + RESERVE_MIB) * MIB)
    if mode == "restore":
        return (48 + RESERVE_PIDS, (384 + RESERVE_MIB) * MIB)
    infra = mode != "controlled"
    return (
        RUNNER_PIDS + RESERVE_PIDS + (INFRA_PIDS if infra else 0),
        (RUNNER_MIB + RESERVE_MIB + (INFRA_MIB if infra else 0)) * MIB,
    )


def inspect_scope(scope, required_pids, required_memory):
    failures = []
    for resource, required in (("pids", required_pids), ("memory", required_memory)):
        limit = (scope / f"{resource}.max").read_text().strip()
        current = int((scope / f"{resource}.current").read_text().strip())
        if current < 0:
            raise ValueError("Invalid cgroup counter")
        if limit != "max":
            maximum = int(limit)
            headroom = maximum - current
            print(f"{scope.name}: {resource} headroom={headroom}, required={required}")
            if headroom < required:
                failures.append(f"{scope.name}: insufficient {resource} headroom")
    return failures


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("all", "orders", "auth", "controlled", "integration", "http", "restore", "build"))
    mode = parser.parse_args().mode
    required_pids, required_memory = budget(mode)
    root = Path("/sys/fs/cgroup")
    uid = os.getuid()
    user_slice = root / "user.slice" / f"user-{uid}.slice"
    service = user_slice / f"user@{uid}.service"
    try:
        if uid == 0 or not service.is_dir():
            raise ValueError("Expected a delegated rootless systemd user slice")
        # Check the shared ancestors, not just the runner's private cgroup.
        failures = []
        for scope in (user_slice, service, root / "user.slice"):
            failures.extend(inspect_scope(scope, required_pids, required_memory))
        info = Path("/proc/meminfo").read_text().splitlines()
        available = next(int(line.split()[1]) * 1024 for line in info if line.startswith("MemAvailable:"))
        if available < required_memory:
            failures.append("Insufficient host available memory")
    except (OSError, ValueError, StopIteration) as error:
        raise SystemExit(f"DEVTOOLS_RESOURCE_BLOCKED: {type(error).__name__}") from None
    if failures:
        raise SystemExit("DEVTOOLS_RESOURCE_BLOCKED: " + "; ".join(failures))
    print("DEVTOOLS_RESOURCE_OK")


if __name__ == "__main__":
    main()
