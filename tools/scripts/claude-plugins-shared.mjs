import { join } from "node:path";

export const PLUGINS = [
  {
    id: "flagridge-ba",
    title: "Flagridge BA",
    src: "plugins/ba",
    role: "ba",
    requiredSkills: [
      "jira-epic-analysis",
      "resume-ba-work",
      "ba-jira-status",
    ],
    helpCommands: [["ba", "--help"], ["ba", "preview", "--help"]],
  },
  {
    id: "flagridge-architect",
    title: "Flagridge Architect",
    src: "plugins/architect",
    role: "architect",
    requiredSkills: [
      "plan-jira-epic",
      "resume-architecture",
      "materialize-work-package",
      "architecture-status",
    ],
    helpCommands: [
      ["architect", "--help"],
      ["architect", "preview", "--help"],
    ],
  },
  {
    id: "flagridge-developer",
    title: "Flagridge Developer",
    src: "plugins/developer",
    role: "developer",
    requiredSkills: [
      "implement-work-package",
      "resume-work-package",
      "developer-status",
      "git-status",
      "connect-git",
      "prepare-git-delivery",
      "commit-approved-changes",
      "publish-branch",
      "create-merge-request",
      "check-delivery-status",
    ],
    helpCommands: [["developer", "--help"]],
  },
  {
    id: "flagridge-quality",
    title: "Flagridge Quality",
    src: "plugins/quality",
    role: "quality",
    requiredSkills: ["review-work-package", "resume-qa", "quality-status"],
    helpCommands: [["quality", "--help"]],
  },
];

export const PLUGIN_ZIP_FILES = PLUGINS.map((p) => `${p.id}.zip`);
export const MANIFEST_CONTRACT = "flagridge.claude-plugins.manifest";

export function distClaudePluginsDir(root, version) {
  return join(root, "dist", "claude-plugins", version);
}

export function repoClaudePluginsDir(root) {
  return join(root, "claude-plugins");
}
