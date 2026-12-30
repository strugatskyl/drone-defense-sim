# Chess and checkers for two

A board game page for two players, each on their own phone. One player creates a game and
gets a 5-character code (or a link); the other types the code or opens the link. Moves show
up on both screens. Checkers has Russian and American rules. It also plays on a single phone.

Live page: https://strugatskyl.github.io/drone-defense-sim/chess/

## Files

| File | What it does |
|---|---|
| `index.html` | The page: layout, colours, the drawings of the pieces. |
| `chess-rules.js` | The rules of chess: legal moves, check, mate, castling, en passant, promotion, draws. No screen code. |
| `checkers-rules.js` | The rules of checkers, Russian and American. No screen code. |
| `link.js` | The connection between phones. Knows nothing about the games. |
| `app.js` | The screen: games list, board, taps, and keeping the game in step with the other phone. |
| `manifest.json`, `icon-*.png` | Let the page be added to a phone's home screen as an app with its own icon. Icons are drawn by `tests/make-icons.js`. |
| `tests/` | Automatic checks. Not needed to play. |

## How two phones stay in step

There is no server of our own and no accounts. A game is one small document: which game,
who plays which colour, and the list of moves. The board is always rebuilt by replaying that
list from the starting position.

After every change a phone sends the whole document to a topic named after the game code on
free public message relays (MQTT brokers over WebSocket; three are used side by side in case
one is down). Every phone in that game receives it and keeps whichever copy is newer. The
relay also remembers the last copy, and each phone keeps its own copy in browser storage, so
closing the page or losing signal does not lose the game.

Some networks (schools, guest Wi-Fi) block WebSockets. For those `link.js` has a second,
slower road that needs only ordinary web requests: ntfy.sh, a public notification service
(send = a POST, listen = a stream of server-sent events). A phone uses it when it cannot reach
any MQTT relay, and the other phones notice and answer the same way. It has a daily message
limit, so it is the spare road, not the main one.

The relays are public test services with no guarantee. Nothing private goes through them:
a first name and the moves. If they ever become unreliable, only `link.js` needs replacing
(for example with Firebase); the rest of the code does not care how messages travel.

Every incoming document is checked field by field and replayed through the rules before it
is shown, so a broken or made-up message cannot put an illegal position on the board.

## Checks

```
cd tests
npm install
npm run rules    # move counts against published reference numbers, plus hand-made positions
npm run link     # the connection, against two local relays
npm run screen   # two browsers play each other over both roads; whole random games are played through the screen
```
