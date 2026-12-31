# Happy Hour

Rolls who does HH each week and keeps everyone's number of turns equal. Static site on GitHub Pages: no server, no build step.

- Mandatory service hosts in pairs, extra service hosts alone. Either way it counts as one turn per person.
- Pairs vary, nobody hosts two weeks in a row if someone else can, and away people are skipped until they return.
- The calendar shows past, planned and expected dates. Locking a month means later changes touch as few weeks as possible.
- A special HH puts someone on a date for an occasion (became extra, farewell, birthday, other). Everyone planned moves back.
- After each HH date the app asks whether it happened. Until answered, it counts as done.
- A person is confirmed for a date once someone has talked to them. A confirmed HH keeps its people and date through every other change, and moves along if the HH day changes. If you change that HH itself, the app says who to tell.
- Each HH can have an invitation song, added and shared from the calendar.
- Weeks from before the app can be filled in from the calendar. They don't count as turns unless switched on.
- Setting someone for a date moves their turn there. They don't keep another one in the same round unless it is confirmed or special.
- `rota.js` is the logic, `app.js` the screen. Run the tests with `node --test`.
- Names are stored only on the phone (localStorage). **Never commit real names or a backup file: this repo is public.**
