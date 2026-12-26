# Happy Hour

Shows whose turn it is to host. Static site on GitHub Pages: no server, no build step.

- `hosts.json` is the rotation everyone sees. Edit it in the app (Edit > Publish) or directly here.
  - `start`: date of the first turn (YYYY-MM-DD). It also sets the weekday.
  - `everyWeeks`: weeks between happy hours.
  - `hosts`: the repeating order. The first name hosts first.
  - `turns`: one-off changes that run before the repeating order. `null` means called off.
- `rota.js` is the schedule logic. Test it with `node --test`.

The turn moves on by itself as dates pass. This repo is public: use first names only.
