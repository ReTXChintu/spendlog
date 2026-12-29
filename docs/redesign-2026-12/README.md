# SpendLog redesign (December 2026)

The app is being rebuilt to feel like something you open because you want to, not because you have to. This file records what was approved, what is built, and what is still to come. It sits beside `docs/design-system.md`, which describes the October 2026 look this one replaces; where the two disagree, this file wins.

## What was approved

The owner approved an interactive prototype of the phone app and the web app on 29 December 2026. Its source is in `prototype/` (one `.dc.html` file per board, plus `canvas.json`). Open `Main.dc.html` for the phone app and `Web.dc.html` for the web app; every figure in them is an example.

Decisions taken with the prototype:

- **Name:** SpendLog stays.
- **Logo:** option B, the "rising log": three ledger lines that grow as they go up, on a rounded plate.
- **Looks:** three, chosen in Settings. **Pop** is the default.
- **Coins:** the reward currency is called coins.
- **Notification voice:** a mix of cheeky, Hinglish and coach.
- **Tabs:** Home, Spends, Play, Circle, Deals.
- **Accounts and statements** are one place: statements live under the account they belong to.
- **Credit cards** show one bar on the card face with what is used, what is available and the limit.
- **No personal spend limit per card.** It was retired from the app earlier and must not come back.

## The three looks

Defined in `apps/mobile-app/lib/theme.dart` as `DsColors.pop`, `DsColors.night` and `DsColors.clean`, and offered through `DsLook`.

| Token | Pop | Night | Clean | Used for |
|---|---|---|---|---|
| `bg` | `#FFF8F2` | `#0F1318` | `#FFFFFF` | Page |
| `sf` | `#FFFFFF` | `#171D25` | `#FFFFFF` | Cards, sheets |
| `sunk` | `#FFEEDF` | `#0A0D11` | `#F3F3F6` | Tracks, neutral tiles |
| `ln` | `#F2DCCB` | `#303A47` | `#E3E3E9` | Card borders |
| `tx` | `#1F1410` | `#F1F5F9` | `#121216` | Text, money out |
| `tx2` | `#5E4A3F` | `#B6C2CF` | `#4A4B54` | Labels |
| `ac` | `#B93D08` | `#7CB7FF` | `#D92B45` | Accent as text: links, active tab, icons |
| `acFill` / `acFillTx` | `#FF7A1A` / `#1F1410` | `#7CB7FF` / `#0F1318` | `#D92B45` / `#FFFFFF` | Filled buttons, switches, the Play tab |
| `hi` / `hiTx` | `#FFD43B` / `#1F1410` | `#FFB59E` / `#0F1318` | `#FFE1E6` / `#8E1228` | Tags, the streak, the logo plate |
| `hero` / `heroTx` | `#FF7A1A` / `#1F1410` | `#1B2634` / `#F1F5F9` | `#D92B45` / `#FFFFFF` | The big "safe to spend" card |
| `good` | `#0B7A4B` | `#5ED9A0` | `#0B7A4B` | Money in |
| `crit` | `#B3261E` | `#FF8A80` | `#A31515` | Problems only |
| Display face | Baloo 2 | Sora | Plus Jakarta Sans | Headings and big figures |

Rules that hold in every look:

- The body face is Plus Jakarta Sans. IBM Plex Mono stays for machine strings (card numbers, raw bank text).
- `ac` must always be readable as text on `bg` and `sf`. In Pop the bright tangerine fails that, so text uses the darker `ac` and fills use `acFill`.
- A big card is a solid colour or quiet slate, never dark with a glowing gold figure. The first palette (violet and gold) was rejected because it looked like a betting app.
- Radii are rounder than before: inputs 12, buttons 14, cards 20, sheets 26.

## Logo

Drawn on a 48 grid: a plate with corner radius 14, and three bars 6.5 high with radius 3.25, all starting at x = 11: y = 12.5 (27 wide), y = 20.75 (19 wide), y = 29 (11 wide).

- In the app it is painted by `DsLogoMark` in the look's `hi` and `hiTx`.
- The app icon is fixed: plate `#FFD43B`, bars `#1F1410`. `apps/mobile-app/assets/app_icon.png` is the full square, `app_icon_fg.png` the bars alone for Android's adaptive icon. Regenerate the launcher icons with `dart run flutter_launcher_icons` in `apps/mobile-app`.
- `brand/` and `apps/frontend/public/` hold the rounded icon and the mark with the wordmark; `docs/design-assets/logo/` holds the SVGs.

## Build stages

1. **The new look everywhere (built, on the `redesign` branch).** Three looks with Pop as default, the new fonts, logo B and the app icon, the new bottom bar (Play holds savings games; Circle holds Family, Groups and People; Deals is what Perks was), Wealth moved out of the bar, and the limit bar on card faces.
2. **Screens (built for the phone, on the `redesign` branch).**
   - Home greets you by name with the date, and its two halves are called Today and Insights.
   - The budget card is the coloured "Safe to spend today" hero, with limits, biggest payments, the savings bucket and subscriptions in a card under it.
   - "Needs you" shows four jobs and keeps the rest behind "Show N more".
   - The avatar at the top opens **Everything**, a page of tiles that replaces the drawer: Wealth, Accounts & cards, Budget, Subscriptions, Loans & EMIs, Savings goals, Ask AI, Entries to check, Blocked, Settings, About, and Log out.
   - In Accounts & cards each account has three sides: **Overview**, **Statements** (its statement password and its statements by month) and **Details** (the vault). The separate Statements screen is now only for the pile that belongs to no account.
   - The Spends list and the payment editor keep their structure, which already had everything the prototype shows, and take the new look.
3. **New things that need the server.** Coins, levels and streaks; daily quests; the morning stories; the family league; the one-tap sorter; notifications rewritten in the three voices; the Deals feed.
4. **The web app.** The same looks, logo and screens in `apps/frontend`.

## Looking at the app without a phone

`apps/mobile-app/tool/look_shots_test.dart` draws the shell and a few widgets in each look to PNG files under `apps/mobile-app/build/look/`:

```
cd apps/mobile-app
flutter test tool/look_shots_test.dart --update-goldens
```

It is not part of the test suite.
