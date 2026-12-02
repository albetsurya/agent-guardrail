#!/usr/bin/env python3
"""Validate and compile each generated Rego workload, recording build provenance."""

from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
import tarfile
import time
from pathlib import Path


def run(command: list[str]) -> None:
    subprocess.run(command, check=True)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--workload-dir", type=Path, required=True)
    parser.add_argument("--opa", default="opa")
    args = parser.parse_args()

    version = subprocess.check_output([args.opa, "version"], text=True).strip()
    for size in (10, 100, 1000):
        directory = args.workload_dir / str(size)
        manifest_path = directory / "manifest.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        expected_hashes = manifest.get("sha256", {})
        for key, filename in (
            ("policy_cedar", "policy.cedar"),
            ("policy_rego", "policy.rego"),
            ("requests", "requests.json"),
        ):
            actual_hash = hashlib.sha256((directory / filename).read_bytes()).hexdigest()
            if actual_hash != expected_hashes.get(key):
                raise RuntimeError(f"{filename} SHA-256 mismatch for workload {size}")

        cedar_source = (directory / "policy.cedar").read_text(encoding="utf-8")
        rego_source = (directory / "policy.rego").read_text(encoding="utf-8")
        if cedar_source.count("permit(") != size:
            raise RuntimeError(f"Cedar policy count mismatch for workload {size}")
        if rego_source.count("permit contains true if") != size:
            raise RuntimeError(f"Rego alternative count mismatch for workload {size}")
        if manifest.get("identity_count") != size or len(manifest.get("identities", [])) != size:
            raise RuntimeError(f"Manifest identity count mismatch for workload {size}")
        if manifest.get("case_count") != 7:
            raise RuntimeError(f"Manifest case count mismatch for workload {size}")

        run([args.opa, "check", "--strict", str(directory / "policy.rego")])

        bundle = directory / "bundle.tar.gz"
        started = time.perf_counter_ns()
        run([
            args.opa, "build", "-t", "wasm", "-e",
            "agentguardrail/authz/decision", "-o", str(bundle),
            str(directory / "policy.rego"),
        ])
        compile_ns = time.perf_counter_ns() - started

        with tarfile.open(bundle, "r:gz") as archive:
            member = next(
                (
                    item
                    for item in archive.getmembers()
                    if item.name == "policy.wasm" or item.name.endswith("/policy.wasm")
                ),
                None,
            )
            if member is None:
                raise RuntimeError(f"OPA bundle for workload {size} has no policy.wasm")
            extracted = archive.extractfile(member)
            if extracted is None:
                raise RuntimeError(f"Could not extract policy.wasm for workload {size}")
            wasm = extracted.read()

        if not wasm:
            raise RuntimeError(f"OPA produced an empty Wasm module for workload {size}")
        (directory / "policy.wasm").write_bytes(wasm)

        manifest["opa_cli_version"] = version
        manifest["opa_wasm_compile_duration_ns"] = compile_ns
        manifest["opa_wasm_module_bytes"] = len(wasm)
        manifest_path.write_text(
            json.dumps(manifest, indent=2, sort_keys=True) + "\n",
            encoding="utf-8",
        )
        print(
            f"compiled {size} rules: {len(wasm)} Wasm bytes "
            f"in {compile_ns / 1_000_000:.3f} ms"
        )


if __name__ == "__main__":
    main()
