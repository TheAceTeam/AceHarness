# Workbuddy expert Agent fixtures

These fixtures are converted from the external Workbuddy expert catalog at:

`https://github.com/ahang1598/doubao-workbuddy-qwenwork-skills/tree/f14481620e68495096ea2868d2cb3ec43e115a11/workbuddy/experts`

Source commit: `f14481620e68495096ea2868d2cb3ec43e115a11`

The source packages use `agents/*.md` files with frontmatter and prose prompts. ACEHarness fixtures use the native Agent YAML fields validated by `roleConfigSchema`. Conversion keeps the stable source name, role description, capabilities, prompt intent, team classification, and declared Skill references where they map to ACEHarness fields. Source-specific hooks, external tool protocols, output paths, identity directives, and post-install behavior are not executed or imported as runtime hooks.

| Fixture | Source package | Coverage |
| --- | --- | --- |
| `system-architect.yaml` | `aicoding-architecture-expert-team/agents/system-architect.md` | Team-pack architecture expert |
| `code-reviewer.yaml` | `engineering-assurance-team/agents/code-reviewer.md` | Review and multi-role engineering assurance |
| `ui-designer.yaml` | `ui-designer/agents/ui-designer.md` | UI and accessibility design |
| `auto-writer.yaml` | `content-creation-expert-prod/agents/auto-writer.md` | Content writing |

The fixtures are test inputs. They are not marketplace sources and do not execute scripts, binaries, or external installation hooks.
