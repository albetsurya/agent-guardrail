# Privacy Policy

**Effective date: 1 December 2026**

This policy explains how the AgentGuardrail open-source software handles information. It applies to the AgentGuardrail source repository and its first-party command-line interface (CLI), MCP server, and core library (collectively, the "Software").

AgentGuardrail is maintained in the GitHub repository [albetsurya/agent-guardrail](https://github.com/albetsurya/agent-guardrail).

## 1. At a glance

- AgentGuardrail is designed to run locally on your machine.
- The Software does not require an AgentGuardrail account or send project state to an AgentGuardrail-operated cloud service.
- The Software does not include first-party telemetry, analytics, advertising trackers, usage reporting, or crash-report uploads.
- Project workflow data is written to the `.agentguardrail/` directory inside the configured project root by default.
- Your AI coding host and any AI model or service it uses are separate services. They may receive prompts and tool inputs or outputs according to their own configuration and privacy terms.

## 2. Information the Software may process

Depending on the commands and MCP tools you use, the Software may process information you or your coding host provide, including:

- Project names, goals, target users, problems, proposed solutions, constraints, assumptions, and open questions.
- MVP scope items, non-goals, deferred items, scope-change proposals, and decisions.
- Milestones, tasks, dependencies, task descriptions, acceptance criteria, and task status.
- Verification records, including evidence text, method, result, provenance, command text, exit code, and optional output excerpts.
- Session handoff summaries, next actions, blockers, changed-file paths, and check descriptions.
- Limited project inventory information, such as the project root path, recognized manifest names, detected technology stacks, selected top-level directories, and selected entry points.

The inventory operation reads selected directory entries and known project manifests (including a project's `package.json`, when present) to produce a local summary. It is not a general-purpose upload or file synchronization feature.

Do not enter passwords, API keys, access tokens, private keys, or other secrets into project descriptions, task text, verification evidence, handoffs, or other AgentGuardrail fields. The Software does not promise to detect or redact every secret that a user or connected AI host includes in that content.

## 3. Where information is stored

By default, AgentGuardrail stores its project workflow state as local JSON and Markdown files under:

```text
<configured-project-root>/.agentguardrail/
```

The state can include project and scope files, milestone and task records, proposals, verification evidence, decisions, alignment checks, session handoffs, idempotency metadata, write-lock data, and recovery backups for malformed state files.

The project root is resolved from the trusted `AGENT_GUARDRAIL_ROOT` environment setting or, when it is not set, the process working directory. The state directory can therefore contain information about your project. Review its contents before sharing or publishing the project.

AgentGuardrail does not encrypt this state itself. File access and protection depend on your operating system, filesystem, account permissions, backups, and any disk-encryption features you enable. State files may be included in Git commits or other backups if you choose to add them; check your repository's ignore rules before committing.

You can remove local AgentGuardrail state by deleting the `.agentguardrail/` directory when the Software is not running. This removes the local records stored there, subject to any copies in your own backups, version control, or other systems. Removing the directory may cause AgentGuardrail to report that the project has not been initialized.

## 4. Transmission, telemetry, and third parties

The first-party AgentGuardrail core, CLI, and MCP server are designed for local execution. The MCP server uses the local `stdio` transport by default. The Software does not intentionally transmit the project state described above to the AgentGuardrail maintainers, and it does not provide a first-party remote synchronization or hosted project-state service.

This does not mean that every part of your development workflow is offline:

- **AI coding hosts and model providers:** When you use AgentGuardrail through Claude Code, Codex, Cursor, OpenCode, Antigravity, or another host, that host may send your prompts, tool inputs, and tool results to its own service or model provider. Those services operate independently of AgentGuardrail and handle information under their own terms and settings.
- **Package registries and source hosting:** Installing or updating software through npm, a package manager, or GitHub may involve requests to those providers. They may process network and installation metadata under their own privacy policies.
- **Other tools you configure:** Hooks, extensions, agents, terminals, plugins, and scripts in your development environment may have their own network, logging, and data-handling behavior. They are not controlled by this policy.

AgentGuardrail does not control the privacy practices or retention periods of these independent services. Review their policies and configure their data-sharing settings directly.

## 5. Access, sharing, and retention

AgentGuardrail does not operate a central account database containing your project records. The Software has no AgentGuardrail user account, remote project workspace, or first-party process for collecting project data from installations.

Local records remain on your machine until you delete them or remove them through your own filesystem and backup processes. If you send information to an AI host, package registry, GitHub, or another third party, that service's retention and deletion rules apply.

Anyone or any process with sufficient access to your project files or local user account may be able to read the local state. Anyone who can control the host process and invoke the configured MCP server may be able to use the capabilities granted by that local process. Use operating-system permissions and your host's approval controls to limit access.

## 6. Security

AgentGuardrail uses local project storage, input schemas, path-boundary checks, and state-integrity controls. These measures reduce certain risks but do not make the Software a universal execution sandbox or guarantee that every host, plugin, dependency, or local process is safe.

The MCP server does not intercept arbitrary file edits, Git operations, or shell commands performed independently by a coding host. Use host-native permissions, hooks, and sandboxing where appropriate. Keep the Software and its dependencies updated, and do not store secrets in workflow records.

For vulnerability reports, use [GitHub Security Advisories](https://github.com/albetsurya/agent-guardrail/security/advisories) rather than posting sensitive details in a public issue.

## 7. Children's privacy

AgentGuardrail is a developer tool and is not designed for children. The maintainers do not knowingly collect personal information from children through the Software.

## 8. Changes to this policy

This policy may be updated when the Software's behavior, integrations, or data practices materially change. The effective date at the top of this page identifies the latest published version. Review this page periodically, especially when upgrading or configuring new integrations.

## 9. Contact

For questions about this policy, open an issue in the [AgentGuardrail GitHub repository](https://github.com/albetsurya/agent-guardrail/issues). Do not include secrets, credentials, private project data, or other sensitive information in a public issue.

For security vulnerabilities, use the private [GitHub Security Advisories](https://github.com/albetsurya/agent-guardrail/security/advisories) channel.
