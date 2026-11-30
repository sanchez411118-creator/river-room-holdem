# River Room

River Room runs play-money, no-limit Texas Hold’em tournaments for 2–10 seats. Each player receives the same starting stack. Blinds increase between hands and the last player with chips wins. The game handles heads-up position, minimum raises, short all-ins, side pots and split pots.

## Play

[Play on GitHub Pages](https://sanchez411118-creator.github.io/river-room-holdem/). **Training setup** changes your solo tournament. To play with friends, choose **Play with friends**, set the pace and seat count, then share the invite. The host can fill spare seats with bots or start a human-only table once two people join. Registration closes when the tournament starts. A returning player can resume their seat from the same browser tab.

| Pace | Starting stack | Initial blinds | Double every | Turn clock |
| --- | ---: | ---: | ---: | ---: |
| Normal | 3,000 | 10 / 20 | 8 hands | 20 s |
| Relaxed | 5,000 | 10 / 20 | 15 hands | 30 s |
| Fast | 1,500 | 25 / 50 | 4 hands | 7 s |
| Ranking pace | 10,000 | 50 / 100 | 11 hands | 5 s |
| We Cup pace | 10,000 | 50 / 100 | 22 hands | 12 s |

The presets follow the [PokerTH Web Client](https://github.com/narmod/pokerth-web-client/blob/main/public/modules/create-presets.mjs). Matches run on River Room. On timeout, a player checks if possible and folds when facing a bet. Hands advance automatically.

Open **Skins** to choose a table host, card back and matching deal and win effects. You can switch during a hand. The game remembers your choice on this device. [Artwork credits](art/CREDITS.txt)

The [Android release](https://github.com/sanchez411118-creator/river-room-holdem/releases/latest) includes the signed APK for Android 8.0 and later. Solo games work offline. Connect to the internet to host or join a friend’s table.

Solo browser play requests a shuffled deck from the [Deck of Cards API](https://deckofcardsapi.com/). If the deck is unavailable or invalid, it uses a local shuffle with Web Crypto. Rooms reveal each player's private cards to that player until showdown. On GitHub Pages, [PeerJS](https://peerjs.com/server/cloud) connects players directly and the host's browser runs the room. Keep the host tab open. Some networks may prevent WebRTC connections. The [server-hosted edition](https://river-room-holdem.cubicbride.chatgpt.site/) uses the HTTP room API.

## Run locally

With Node.js 22 or later, run `npm start` and open `http://127.0.0.1:8787/`. There are no dependencies to install. Run `npm test` to check the game engine and HTTP API.

## Solo API

The Node server also provides a JSON API for programmatic play. It creates a separate solo table for each caller and advances the bots between requests. Table IDs grant access to their tables. Sessions live in memory and expire after one hour of inactivity.

| Method and path | Result |
| --- | --- |
| `GET /api/health` | Server status |
| `POST /api/tables` | New table and its current state, including the table ID |
| `GET /api/tables/{id}` | Current state for this table |
| `POST /api/tables/{id}/action` | Apply a player move and return updated state |
| `POST /api/tables/{id}/next` | Deal the next hand after the current one ends |

Include the latest `revision` in both mutation requests to prevent duplicate actions. For an action, include a `type` of `fold`, `check`, `call`, or `raise`. A raise also takes a `total`, the player’s total contribution for the current betting round. Use the response’s `legal` field to choose the action and amount. A stale revision returns HTTP 409 and the latest state.

~~~sh
curl -X POST http://127.0.0.1:8787/api/tables
curl -X POST http://127.0.0.1:8787/api/tables/TABLE_ID/action \
  -H 'Content-Type: application/json' \
  -d '{"revision":1,"type":"fold"}'
~~~

## Room API

| Method and path | Result |
| --- | --- |
| `POST /api/rooms` | Create a room with `name` and optional `preset`, `seatCount`, `fillBots` |
| `POST /api/rooms/{code}/join` | Join with a JSON body containing `name` |
| `GET /api/rooms/{code}` | Read the current view for your seat |
| `POST /api/rooms/{code}/start` | Start the first hand as host |
| `POST /api/rooms/{code}/action` | Act when it is your turn |
| `POST /api/rooms/{code}/next` | Deal another hand |

Supply the returned seat token as an `Authorization: Bearer TOKEN` header after joining. For start, action, and next requests, pass the current `revision`. The action format matches the solo API. A 409 carrying an updated view means the caller should replace its local state before retrying. Both create APIs accept a `seatCount` from 2 to 10 and the preset IDs `normal`, `relaxed`, `fast`, `ranking` or `wecup`. The host can deal the next hand early. Polling advances a room after its between-hand countdown.

`npm start` runs both APIs locally. Multiplayer uses in-memory rooms locally and D1 on the hosted Worker. To build the Worker bundle, run `npm run build`.
