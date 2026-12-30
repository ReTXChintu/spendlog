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
| `ac` | `#B93D08` | `#7CB7FF` | `#C81E3A` | Accent as text: links, active tab, icons |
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
3. **Reasons to come back (built, on the `redesign` branch).**
   - **Coins** (`/rewards` on the server, `apps/backend/src/modules/rewards`): 10 for the day's check-in, 5 for giving a payment its first category, 30 for a day with payments and none left unnamed, 20 for a day a transfer counted in a savings game. Each job is paid once. Everything is added up from one ledger of reward events.
   - **Streak** with freezes: a freeze costs 200 coins, covers one missed day, and two is the most anyone holds.
   - **Levels** from coins ever earned (Starter to Legend), **badges**, and three **quests** a day.
   - **Family league**: the owner and their kids' logins by coins earned this week. A kid checks in by opening the app and earns 5 for writing down a spend; Kid mode shows their coins and streak.
   - **Phone**: coins in the top bar; Rewards (level, freezes, badges, history); a streak card on Home; Play opens with the level, streak, quests and league above the savings games; "Name your spends", the one-tap sorter; and the morning **stories** row on Home.
   - **Notification voices**: cheeky, Hinglish, coach, or a mix, picked in Settings. The phone's own reminders use it, and so do the server's card-bill and subscription-renewal notifications; a streak nudge goes out at 8:30 pm on days not checked in. Other server notifications keep their plain wording for now.
   - **Spend pings**: one note at 8 pm when a shop has been paid four or more times in the week and again that day, at most once a week per shop. It says the count and the total, in the chosen voice, and can be switched off in Settings (`apps/backend/src/modules/rewards/pings.ts`).
   - **Deals feed** (built after v0.12.0, on the `deals-feed` branch; `/deals` on the server, `apps/backend/src/modules/deals`):
     - **Where it comes from.** The user's saved coupons and card offers, plus offers found online once a morning (7 am) with the user's own Gemini key and Google Search, for the cards they hold and the six shops they pay most. Only card and shop names leave the server, and nobody from the user's contacts.
     - **Finds are claims.** One is kept only if it names a page it was read on, says what it is worth, and (for a card offer) belongs to a card the user holds. It is shown apart, as "Found on <site>. Check it before you use it.", until it is saved (it becomes a perk marked for review) or dismissed. Looking online can be switched off on the Deals screen.
     - **Search needs the right key.** Google Search comes with a paid Gemini key; a free key has it on only a few models. The finder tries the user's model, then `gemini-flash-latest`, `gemini-2.5-flash` and `gemini-2.5-flash-lite`, and says so on the Deals screen when none can search.
     - **Card benefits.** Each credit card can hold counted benefits: so many lounge visits a month, quarter or year, ticked off by hand, and a fuel surcharge waiver worked out from fuel paid on the card. Gemini can fill them in from the card's name; each stays marked "To check" until the user saves it.
     - **Screens.** Deals opens with "Where are you paying?" and the usual shops as one-tap answers, then "Deals for you", "Found online" and "Card perks" above the saved list. Home shows the "Deals for you" strip.
4. **The web app (built, on the `redesign` branch).** The same three looks, logo and navigation in `apps/frontend`, with Circle and Play pages, the Home hero, the card limit bar and statements under each account. Coins, the streak, quests, stories, Rewards and the sorter are there too, from one shared store (`src/lib/rewards.ts`). The voice and the spend-pings switch are only on the phone, where notifications arrive.

## Looking at the app without a phone

`apps/mobile-app/tool/look_shots_test.dart` draws the shell and a few widgets in each look to PNG files under `apps/mobile-app/build/look/`:

```
cd apps/mobile-app
flutter test tool/look_shots_test.dart --update-goldens
```

It is not part of the test suite.
