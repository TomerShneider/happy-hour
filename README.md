# Happy Hour

Rolls who does HH each week and keeps everyone's number of turns equal. Static site on GitHub Pages: no server, no build step.

- Mandatory service hosts in pairs, extra service hosts alone. Either way it counts as one turn per person.
- `rota.js` is the logic, `app.js` the screen. Run the tests with `node --test`.
- Names are stored only on the phone (localStorage). **Never commit real names or a backup file: this repo is public.**
