/** Written to the vault (and so to the repository) the first time sync is connected, if no CLAUDE.md exists yet. */
export const CLAUDE_NOTE_PATH = 'CLAUDE.md';

export const CLAUDE_NOTE = `# How Claude uses this vault

This repository is the owner's **ATLAS** vault, synced from the ATLAS app on their iPad. It is their second brain:
read it to understand their projects, decisions and ideas, and add to it when asked.

## Reading
- Every note is a Markdown file. Folders are topics or projects.
- \`[[Note name]]\` links to another note (by file name, without \`.md\`); \`[[Note#Heading|label]]\` links to a heading.
- \`#tag\` marks a topic. Frontmatter (between \`---\` lines at the top) holds properties such as \`tags:\` and \`related:\`.
- \`.atlas/canvas/*.canvas\` files are visual boards (JSON Canvas). They only arrange notes; don't edit them unless asked.

## Writing
- Put notes you create in the \`Claude/\` folder unless the owner says where they go.
- Edit the owner's own notes only when asked to. Keep their wording, links and frontmatter.
- Use plain Markdown, \`[[links]]\` to existing notes and \`#tags\` the vault already uses.
- One topic per note, with a clear title as the file name (for example \`Claude/Weekly plan 2026-W52.md\`).
- Commit straight to the default branch with a short message saying what you changed.

## Never
- Never delete or rename notes unless the owner asks: deletions here move notes to the Trash on the iPad.
- Never touch \`.atlas/\` files other than canvases, and never add secrets, tokens or passwords.

ATLAS syncs about every minute while it is open, and when it is opened or closed. If a note was changed on the iPad
and here at the same time, ATLAS keeps both: the repository version appears as "Name (from GitHub <date>)".
`;
