---
name: oss-contribution-quality
description: Checklist and standards for writing high-craft, human-reviewable open-source pull requests, packaging submissions, and maintainer communications without generic filler or template omissions.
---

# Open-Source Contribution Quality

Use this skill before opening or updating any external pull request, package submission (Flathub, Homebrew, F-Droid, AUR), or issue report.

## 1. Respect Maintainer Policies First

Before writing a single line of a PR description or manifest:
1. Read `CONTRIBUTING.md`, `PULL_REQUEST_TEMPLATE.md`, and automated checker rules in the target repository.
2. Check whether the project has an **AI policy** (for example, Flathub forbids AI-generated or AI-automated submission PRs and review interactions). If a project requires human-authored submissions, **never** spoof human authorship or submit via an agent; instead prepare local artifacts and a checklist for the human maintainer to review and submit directly.
3. Preserve every mandatory section and checkbox of the repository's PR template verbatim. Automated checkers frequently reject PRs that delete or reword required template headings.

## 2. Writing Quality and Tone

Write like a concise, respectful engineer who values the reviewer's time:
- State **what changed**, **why it is needed**, and **how it was tested** in plain sentences.
- Keep paragraphs short (2 to 4 lines). Use concrete file paths, commands, and observed outputs rather than vague claims.
- Avoid promotional adjectives ("seamless", "comprehensive", "robust", "cutting-edge"), repetitive bullet padding, and generic boilerplate summaries.
- Never use filler transitions or apologies. If something was not tested (for example, a platform you do not have hardware for), state that plainly under a "Not tested" line.

## 3. Technical Verification Before Opening a PR

1. **Build from source whenever possible.** Repacking prebuilt binaries (`.deb`, `.AppImage`) is frequently rejected by Linux distribution registries unless upstream source builds are impossible and explicitly justified.
2. **Run the target repo's own linters and validators locally** (for example, `flatpak-builder-lint`, `brew audit --strict`, `fdroid lint`) and paste the exact pass result.
3. **Include required runtime evidence** (such as a short screen recording of the installed Flatpak running on Linux when requested by the template).
4. **Keep the diff minimal and scoped.** One logical change per PR. Do not reformat unrelated files or include generated scratch artifacts.

## 4. Pre-Submission Checklist

- [ ] Target repo's `CONTRIBUTING.md` and AI/automation policy checked and respected.
- [ ] Every required heading, checkbox, and attachment in `PULL_REQUEST_TEMPLATE.md` is present and truthfully completed.
- [ ] Manifest/code builds cleanly from source (or binary repack is explicitly allowed and documented).
- [ ] Local linter/validator passed on the exact commit being submitted.
- [ ] PR body is concise, factual, free of hype, and clearly states what was tested and what was not.
- [ ] Any AI-assisted code or packaging is transparently disclosed where the project asks for disclosure.
