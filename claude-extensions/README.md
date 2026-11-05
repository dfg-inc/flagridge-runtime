# Praxis Runtime

Install this Claude Desktop Extension once. Role plugins use its tools.

## Install (no terminal)

1. Claude Desktop → **Settings** → **Extensions** → **Advanced settings** → **Install extension**
2. Select `praxis-runtime.mcpb` from this folder
3. Optionally configure Jira Base URL, Email, Project Key and API Token (sensitive;
   stored in OS Keychain / Credential Manager). Leave them empty for local workflows
   without Jira. Configure all required Jira fields before using Jira operations.
4. Install the role plugins from their repositories' Releases or the Praxis marketplace
   described in the [main installation guide](../README.md#install).
5. Start a new chat, select the product folder and invoke a role Skill.

Runtime settings are optional. Missing Jira configuration does not block local workflows;
Jira operations report `JIRA_CONFIG_UNAVAILABLE` until configured. Leave **Approval mode**
empty to retain the default approval behavior.

Do not use `launchctl setenv`, `source .env`, or paste tokens into chat.

To update Jira later: **Settings → Extensions → Praxis Runtime → Settings**. No reinstall required.

Organization owners may upload this custom desktop extension where Team/Enterprise deployment is supported. Public directory publishing is not required.

Claude Desktop installation remains a manual check after each release.
