# Out Of Scope

Updated: 2026-11-29

- Replacing the current workflow runtime with a new graph execution engine.
- General arbitrary loops, self-modifying workflows, or unrestricted cyclic graphs in the first lightweight release. Supervisor retries are bounded node iterations only.
- Full external application integration marketplace; the initial Agent market only packages Agent configs and declared Skill dependencies.
- Automatic execution of repository install scripts, arbitrary binaries, or post-install hooks.
- Private repository credential UX beyond the existing source/authentication mechanism.
- Replacing all existing state-machine runtime semantics with visual-only metadata.
- Migrating from `reactflow` to `@xyflow/react` as a separate effort.
- Redesigning unrelated workflow run history, chat, model, or settings pages.
- Building a new run-board runtime, database projection, or React Flow execution view. The run board remains prompt-generated Markdown rendered by existing capabilities.
- Changing existing state-machine configuration behavior as a side effect of the new canvas.
