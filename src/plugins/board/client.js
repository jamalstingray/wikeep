// ```board
// # To do
// - Write the announcement @Mia
// # Done
// - Pick a name
// ```
const word = /^[\p{L}\p{M}\p{N}_-]+/u;
const inWord = /[\p{L}\p{M}\p{N}_]/u;
/** The people here, longest name first. Someone with a public link can't ask for them. */
let people;
const everyone = () => (people ??= fetch('/api/people').then((r) => (r.ok ? r.json() : [])).then((all) => all.map((p) => p.name).sort((a, b) => b.length - a.length)).catch(() => { people = undefined; return []; }));

/** Puts #tags and the people named with @ in a frame. "@Mia Lee" is one name if there is a Mia Lee, and mia@example.com is none. */
function mark(card, text, names) {
  card.replaceChildren();
  let from = 0;
  for (const { 0: sign, index } of text.matchAll(/(?<![\p{L}\p{M}\p{N}_])[@#]/gu)) {
    if (index < from) continue;
    const rest = text.slice(index + 1);
    const name = sign === '@' && names.find((n) => rest.slice(0, n.length).toLowerCase() === n.toLowerCase() && !inWord.test(rest[n.length] ?? ''));
    const found = name ? rest.slice(0, name.length) : word.exec(rest)?.[0];
    if (!found) continue;
    const s = document.createElement('small');
    s.textContent = sign + found;
    card.append(text.slice(from, index), s);
    from = index + 1 + found.length;
  }
  card.append(text.slice(from));
}

function draw(el, text) {
  const named = [];
  let column = null;
  for (const line of text.split('\n')) {
    const head = /^#+\s+(.+)$/.exec(line);
    const card = /^\s*[-*]\s+(?:\[([ xX])\]\s+)?(.+)$/.exec(line);
    if (head) {
      column = document.createElement('section');
      const h = document.createElement('h4');
      h.textContent = head[1];
      column.append(h);
      el.append(column);
    } else if (card) {
      if (!column) throw new Error('Start with a column, like "# To do".');
      const c = document.createElement('div');
      c.className = `card${/x/i.test(card[1] ?? '') ? ' done' : ''}`;
      mark(c, card[2], []);
      if (card[2].includes('@')) named.push([c, card[2]]);
      column.append(c);
    }
  }
  if (!el.children.length) throw new Error('Start with a column, like "# To do".');
  for (const s of el.children) { const n = document.createElement('span'); n.textContent = s.querySelectorAll('.card').length; s.querySelector('h4').append(' ', n); }
  if (named.length) void everyone().then((names) => { for (const [c, t] of named) mark(c, t, names); });
}
export default (wikeep) => wikeep.block('board', { title: 'Board', detail: 'Columns of cards', sample: '# To do\n- First card\n- Second card @someone\n# Doing\n# Done\n- [x] Finished card', draw });
