/** The pages a new wiki starts with. They double as a tour. */
export const WELCOME: { key: string; under?: string; title: string; icon: string; template?: boolean; body: string }[] = [
  {
    key: 'write', title: 'Writing a page', icon: '✏️',
    body: `Press **Edit** (or the \`E\` key) and start typing. Everything saves by itself.

## Quick ways to add things

| Type this | To get |
| --- | --- |
| \`/\` on a new line | A menu of everything you can add |
| \`[[\` | A link to another page |
| \`- [ ]\` | A task you can tick |
| \`#\`, \`##\`, \`###\` | Headings |

You can paste or drop pictures and files straight onto the page.

## Things worth trying

- [x] Open this page
- [ ] Edit it together with someone, and watch their cursor move
- [ ] Press **Ctrl K** (or **⌘ K**) and search for a word

> [!TIP]
> Made a mistake? Open **History** to see every version and go back to any of them.

## Code and diagrams

\`\`\`js
const hello = (name) => \`Hello, \${name}\`;
\`\`\`

\`\`\`mermaid
flowchart LR
  Idea --> Draft --> Review --> Page
\`\`\`
`,
  },
  {
    key: 'fresh', title: 'Keeping pages true', icon: '🗓️',
    body: `Most wikis fail for the same reason: pages quietly go out of date, and people stop trusting them.

Give an important page **someone to look after it** and **how often to check it**. When the time comes, that person gets a reminder. They read it through, fix what changed, and press **Still correct**. Everyone can see the date stamped on the page.

**Needs care** in the sidebar lists every page that is overdue, and every link that leads nowhere.
`,
  },
  {
    key: 'ai', title: 'Working with AI', icon: '🤝',
    body: `Your AI tools can search and read this wiki, with exactly the access you have.

Create a key under **Settings → AI and keys** and choose what it may do:

- **Read** — find and read pages.
- **Suggest** — propose edits. Nothing changes until a person accepts it.
- **Write** — change pages directly. History always shows which edits were made using AI.

Suggest is the best place to start.
`,
  },
  {
    key: 'meeting', title: 'Meeting notes', icon: '📋', template: true,
    body: `**Date:** {{date}}\n**Started by:** {{name}}\n**People:** \n\n## What we talked about\n\n- \n\n## What we decided\n\n- \n\n## Who does what\n\n- [ ] \n`,
  },
  {
    key: 'howto', title: 'How-to guide', icon: '🧭', template: true,
    body: `Who this is for, and when to use it.\n\n## Before you start\n\n- \n\n## Steps\n\n1. \n2. \n3. \n\n## If it goes wrong\n\n- \n`,
  },
  {
    key: 'decision', title: 'Decision record', icon: '⚖️', template: true,
    body: `**Status:** Proposed\n**Decided by:** \n\n## The question\n\n\n\n## What we chose, and why\n\n\n\n## What else we looked at\n\n- \n\n## What this means for us\n\n- \n`,
  },
];
