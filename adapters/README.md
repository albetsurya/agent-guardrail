# Platform adapter packages

This folder contains provider-specific packaging/configuration examples. The canonical business logic remains in `packages/core/`; canonical Agent Skills remain in `/skills`.

The checked-in provider copies are templates for inspection and testing. When changing canonical Skills, update or regenerate the provider copies as part of the release workflow. Never let provider copies become separate sources of product behavior.

Adapters in this repository include manifest/schema validation and skill synchronization checks (`pnpm skills:check`). End-to-end interactive host session certification remains platform-dependent; see `docs/platform-compatibility.md`.
