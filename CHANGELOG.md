# Changes

## 0.4.0

- **Choose who can reach the wiki**, in Settings, under People: only this computer, private in your own network (`wikeep --wifi`), or public with a link that works from anywhere (`wikeep --share`). The public link needs cloudflared, a free program from Cloudflare.
- One invite link that many people can join with
- **Twelve looks**: light, white, sand, rose, ocean, mint, dark, black, night blue, dim, plum and forest
- `npx @uniqueoss/wikeep` starts on older versions of Node.js too. Wikeep then gets the right one from nodejs.org for itself, once, and leaves yours alone.
- Keys for the API can end on a date
- People you mention while editing a comment are told about it
- Search finds accented words however they were typed

## 0.3.0

**Your words are safe**
- Fixed: a tab that lost its connection before anyone had typed could come back with the text of the page doubled
- When Wikeep says "Saved", the words survive a power cut too
- If the disk is full, Wikeep tells you, keeps your words, and stores them once there is room
- Only one Wikeep can use a data folder at a time
- Your data is copied before every update, and copies are checked to make sure they can be read
- `wikeep restore` goes back to a copy, and `wikeep check` looks for damage

**Made for large teams**
- With 20,000 pages, 300 people connected and 60 of them typing, a page opens in 2 ms. It took over 3 seconds before.
- Exports, imports, uploads and daily copies of any size, without anyone having to wait for them

**Who can open what**
- Limit a page to some people or groups, for opening or only for editing. It counts for the pages inside it, and nobody else sees that the page exists.
- `wikeep owner` makes someone the owner when the owner is gone

**For companies**
- Okta, Microsoft Entra and other systems can add and remove people and groups by themselves (SCIM 2.0)
- Groups can come from single sign-on or the company directory
- Rules for everyone: two-step sign-in, public links, how long people stay signed in, who can create spaces, who can export
- See where you are signed in, and sign out a lost phone from anywhere
- Change your email address
- Hand the wiki over to a new owner, and pick up private spaces whose people have all left
- Forget someone who left: their name and activity go, what they wrote stays
- Everyone can download what the wiki knows about them

**Getting things done**
- **Tasks**: write `- [ ] Book the room @Sam 2027-01-31` on any page. Sam finds it in one list with all other tasks, gets a notice, and another one when the day has come.
- **Please read this**: ask everyone, or some people, to confirm that they read a page, and see who has. People who join later are asked too.
- **Suggest an edit** to a page you can only read
- **Insights** for a space: what is read, what is forgotten, and what people searched for without finding it
- A **list of pages** inside a page, by tag, by space, or the pages inside it. It is always up to date.
- Put a link to YouTube, Vimeo, Loom, Figma, Google Docs, Miro or CodePen on a line of its own to show it in the page. The other site hears nothing until somebody clicks.
- **Move in from Confluence and Notion**: choose the zip they give you. Pages keep their order, links, pictures and tables.

**Running it**
- A health page says what needs a look: the disk, copies, email, encryption, search
- Send the daily copy to Amazon S3, Cloudflare R2, Backblaze B2, MinIO and others, locked with a passphrase if you want
- `wikeep download` brings a copy back on a new server
- `/metrics` for Prometheus, and logs as JSON
- When something goes wrong, people see a short code that leads to the right place in the log
- Old versions take a small part of the room they did. Every version is still there, and the history shows all of them.
- Delete one old version for good, for when somebody pasted a password
- The trash can empty itself after 30 days, 90 days or a year
- Large files over a slow connection are no longer cut off after five minutes
- Hear about new versions, if you want to
- A guide for running Wikeep for a team: docs/run.md

**Tighter**
- Only the owner can change the mail server and the wiki's address now. An admin could have used them to catch a link for a new password.
- Someone who is signed out from somewhere else sees the sign-in page, not "Connection lost"
- A script that asks too often is slowed down, so it cannot slow the wiki down for people

**Smaller things**
- People who type at the same time share one entry in the history, with all their names on it
- Mentioning @Samuel no longer tells Sam too
- Search finds words of one or two letters quickly, which matters most in Chinese and Japanese
- A tab that is still open after an update says so
- Code in Go, Rust, Java, PHP, C++, and Bash has colors while you type

## 0.2.0

**Signing in**
- Single sign-on with Google, Microsoft, GitHub and anything that speaks OpenID Connect
- LDAP and Active Directory
- Two-step sign-in with an authenticator app and recovery codes
- Reset a forgotten password by email

**News where people are**
- Email for invites and for notices nobody has seen
- Slack, Mattermost, Discord, Microsoft Teams, and signed webhooks for your own programs
- Search the wiki from Slack
- Follow a page to hear when it changes

**On the page**
- Drawings you can edit again, bar, line and pie charts, boards, and sortable CSV tables
- Show any page as slides
- Print or save as PDF, with the pages inside it and a list of contents
- Reactions on comments, how many people have seen a page, and the files on it

**Finding things**
- Ask the wiki a question, with an AI service you choose
- A map of how pages link to each other
- Search finds files by name
- A page for each person: what they look after and worked on

**Running it**
- Groups
- Plugins, and your own CSS
- Daily copies
- Import Word and HTML files
- The app in German, Spanish, French, Hindi, Japanese, Portuguese and Chinese
- Docker image for Intel and ARM
- A Python package that brings Node.js along

Upgrading from 0.1.0 needs no steps. Your data is updated on the first start. Make a copy first with `wikeep backup <folder>`.

## 0.1.0

The first version.
