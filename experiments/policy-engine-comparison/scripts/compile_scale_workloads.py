#!/usr/bin/env python3
"""Validate and compile each generated Rego workload, recording build provenance."""

from __future__ import annotations

import argparse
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
                (\n                    item\n                    for item in archive.getmembers()\n                    if item.name == "policy.wasm" or item.name.endswith("/policy.wasm")\n                ),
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

        manifest_path = directory / "manifest.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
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
