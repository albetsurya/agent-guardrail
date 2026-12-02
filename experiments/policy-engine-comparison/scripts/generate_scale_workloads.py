#!/usr/bin/env python3
"""Generate deterministic, semantically equivalent Cedar and Rego scale fixtures."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

GENERATOR_VERSION = "1.0.0"
WORKLOAD_SIZES = (10, 100, 1000)
ACTION = "calendar.event.create"
RESOURCE = "team-calendar"
TENANT = "org-scale"


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def cedar_source(identities: list[str]) -> str:
    blocks = []
    for identity in identities:
        blocks.append(
            'permit(\n'
            f'    principal == Agent::"{identity}",\n'
            f'    action == Action::"{ACTION}",\n'
            f'    resource == Calendar::"{RESOURCE}"\n'
            ')\n'
            'when {\n'
            f'    context.tenant == "{TENANT}"\n'
            '};'
        )
    return "\n\n".join(blocks) + "\n"


def rego_source(identities: list[str]) -> str:
    lines = [
        "package agentguardrail.authz",
        "",
        "import rego.v1",
        "",
        "default decision := {\"outcome\": \"DENY\", \"reason_code\": \"policy.default_deny\"}",
        "",
    ]
    for identity in identities:
        lines.extend([
            "permit contains true if {",
            f'    input.principal.id == "{identity}"',
            f'    input.action.id == "{ACTION}"',
            f'    input.resource.id == "{RESOURCE}"',
            f'    input.tenant == "{TENANT}"',
            "}",
            "",
        ])
    lines.extend([
        'decision := {"outcome": "ALLOW", "reason_code": "policy.permit"} if {',
        "    count(permit) > 0",
        "}",
        "",
    ])
    return "\n".join(lines)


def request(principal: str, *, tenant: str = TENANT,
            action: str = ACTION, resource: str = RESOURCE) -> dict:
    return {
        "input": {
            "principal": {"type": "agent", "id": principal},
            "action": {"id": action},
            "resource": {"id": resource},
            "tenant": tenant,
        }
    }


def generate(size: int, output_dir: Path) -> dict:
    identities = [f"scale-agent-{index:04d}" for index in range(size)]
    middle = size // 2
    cases = [
        {"name": "first_match", "expected": "ALLOW",
         **request(identities[0])},
        {"name": "middle_match", "expected": "ALLOW",
         **request(identities[middle])},
        {"name": "last_match", "expected": "ALLOW",
         **request(identities[-1])},
        {"name": "unknown_identity", "expected": "DENY",
         **request("scale-agent-not-registered")},
        {"name": "wrong_tenant", "expected": "DENY",
         **request(identities[0], tenant="other-org")},
        {"name": "wrong_action", "expected": "DENY",
         **request(identities[0], action="calendar.event.delete")},
        {"name": "wrong_resource", "expected": "DENY",
         **request(identities[0], resource="private-calendar")},
    ]

    cedar = cedar_source(identities).encode()
    rego = rego_source(identities).encode()
    corpus = (json.dumps(cases, indent=2, sort_keys=True) + "\n").encode()
    output_dir.mkdir(parents=True, exist_ok=True)
    (output_dir / "policy.cedar").write_bytes(cedar)
    (output_dir / "policy.rego").write_bytes(rego)
    (output_dir / "requests.json").write_bytes(corpus)

    manifest = {
        "generator_version": GENERATOR_VERSION,
        "workload_size": size,
        "identity_prefix": "scale-agent-",
        "identity_count": len(identities),
        "identities": identities,
        "action": ACTION,
        "resource": RESOURCE,
        "tenant": TENANT,
        "case_count": len(cases),
        "sha256": {
            "policy_cedar": sha256(cedar),
            "policy_rego": sha256(rego),
            "requests": sha256(corpus),
        },
    }
    (output_dir / "manifest.json").write_text(
        json.dumps(manifest, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output-dir", type=Path, required=True)
    args = parser.parse_args()
    for size in WORKLOAD_SIZES:
        manifest = generate(size, args.output_dir / str(size))
        print(
            f"generated {size} independent permits "
            f"(requests={manifest['case_count']}) at {args.output_dir / str(size)}"
        )


if __name__ == "__main__":
    main()
