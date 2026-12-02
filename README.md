# River Room

River Room runs play-money, no-limit Texas Hold’em tournaments for 2–10 seats. Each player receives the same starting stack. Blinds increase between hands and the last player with chips wins. The game handles heads-up position, minimum raises, short all-ins, side pots and split pots.

## Play

[Play on GitHub Pages](https://sanchez411118-creator.github.io/river-room-holdem/). Open **训练** to set up a solo tournament, or **好友** to create or join a private room. The host can fill spare seats with bots or start a human-only table once two people join. Registration closes when the tournament starts. Returning to the same browser profile or Android installation restores the seat, including after the app closes. The invite contains only a room code.

| Pace | Starting stack | Initial blinds | Double every | Turn clock |
| --- | ---: | ---: | ---: | ---: |
| Normal | 3,000 | 10 / 20 | 8 hands | 20 s |
| Relaxed | 5,000 | 10 / 20 | 15 hands | 30 s |
| Fast | 1,500 | 25 / 50 | 4 hands | 7 s |
| Ranking pace | 10,000 | 50 / 100 | 11 hands | 5 s |
| We Cup pace | 10,000 | 50 / 100 | 22 hands | 12 s |

The presets follow the [PokerTH Web Client](https://github.com/narmod/pokerth-web-client/blob/main/public/modules/create-presets.mjs). Matches run on River Room. On timeout, a player checks if possible and folds when facing a bet. Hands advance automatically.

For a looser table, choose **休闲（松桌）**. Deep-stacked opponents take more cheap flops together. In training, choose **进阶** for more pressure. Bots can steal the blinds, semi-bluff draws, and follow up on a turn that fits their earlier bets. They use their own cards, the board and public betting actions. These decisions work offline in the APK.

Tap your character to choose among 53 Zenless Zone Zero agent entries from 22 factions. Search by name or filter by faction. Your choice changes your seat portrait, card back and table effects, and friends see your selected character. Training opponents draw from the full roster. The same panel offers reduced motion and optional table sounds. [Artwork credits](art/CREDITS.txt)

The Chinese mobile table keeps your hand, call price, turn clock and actions in view. Open **训练** to pick a pace, seat count and bot difficulty. The app saves solo play locally. **复盘** keeps the last 30 completed hands, replays their public cards street by street, and lets you retry a completed solo decision without changing your stack. It also includes three weekly practice questions.

Install the [signed Android APK](https://github.com/sanchez411118-creator/river-room-holdem/releases/download/v1.6.0/River.Room.apk) on Android 8.0 or later. Version 1.6.0 fixes the missing home screen in 1.5.0. Install it over your existing copy to keep your training history. All 53 character outfits are included for offline play. Connect to the internet to host or join a friend’s table.

Solo browser play requests a shuffled deck from the [Deck of Cards API](https://deckofcardsapi.com/). If the deck is unavailable or invalid, it uses a local shuffle with Web Crypto. The APK, GitHub Pages and [hosted game](https://river-room-holdem.cubicbride.chatgpt.site/) use the same server for new friend rooms. Other players can continue after the host disconnects. Only your own cards are visible until showdown, and folded cards stay private. Existing direct-connect rooms hosted by 1.3 clients can still be joined from the APK or GitHub Pages while their original host is online.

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
| `POST /api/rooms/{code}/rematch` | Open the next tournament in the same room with fresh stacks |
| `POST /api/rooms/{code}/ready` | Confirm a seat in the rematch |
| `POST /api/rooms/{code}/takeover` | Take over a waiting or finished room after the host has been absent for 60 seconds |
| `POST /api/rooms/{code}/skin` | Set your own seat's character with a `skin` ID; repeated choices are idempotent |

Supply the returned seat token as an `Authorization: Bearer TOKEN` header after joining. Create and join optionally accept a chosen `skin` and a private random UUIDv4 `requestId`; repeating the same admission request recovers the original seat after a lost response. Keep the request ID and seat token on the device. Betting and room-management mutations require the current `revision`. A 409 with an updated view means the caller should replace its local state before acting again. Both create APIs accept a `seatCount` from 2 to 10 and the preset IDs `normal`, `relaxed`, `fast`, `ranking` or `wecup`. The host can deal the next hand early. Polling applies the turn timeout and starts the next hand. In a rematch, everyone can confirm immediately. After a minute the host can start with confirmed players, subject to the room's minimum.

`npm start` runs both APIs locally. Multiplayer uses in-memory rooms locally and D1 on the hosted Worker. To build the Worker bundle, run `npm run build`.
