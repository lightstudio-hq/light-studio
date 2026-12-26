---
'@psb/core-schema': patch
'@psb/project-io': patch
'@psb/media': patch
'@psb/git-service': patch
'@psb/validation': patch
'@psb/compose': patch
'@psb/site-runtime': patch
'@psb/templates': patch
'@psb/ui-tokens': patch
'@psb/ui-kit': patch
'@psb/checks': patch
'@psb/skill-cli': patch
'@psb/i18n': patch
---

Harden security boundaries, data integrity, and runtime reliability across Light Studio packages and apps: isolate prototype preview iframes and tighten AST/CSS/HTML guards, enforce realpath original-file and repository boundaries, harden MCP authentication/session locking and deploy-sync SSRF/rollback safety, serialize Studio saves and optimize block catalog loading, improve media/trash/forward-restore atomicity, and fix WCAG contrast and keyboard accessibility issues.
