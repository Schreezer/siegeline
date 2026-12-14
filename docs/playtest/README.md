# Siegeline local playtest

The original 30-second build was exercised in Chromium on a desktop viewport and with iPhone 14 touch emulation at 390 CSS pixels. The battlefield used WebGL and loaded the bundled models, fonts, and audio.

- [Lobby](lobby.png)
- [Click-only battle](battle-desktop.png)
- [Touch layout](battle-phone.png)
- [Online battle from a shared invite](multiplayer.png)
- [Anthropic standing order applied at deployment](general-order.png)
- [Anthropic rival dispatch](rival-general.png)

The desktop playtest changed the wave draft, upgraded the mine, queued a conditional hold, aimed Bombard, undid a standing order, and decoded the bundled audio cues. The touch run checked Army and Defenses tabs, Hold, Zoom, and page width. Two separate Chromium profiles exercised invite copying, room joining, draft isolation, refresh and resume, forfeits, and quick match. The Anthropic run exercised a live standing order, next-wave activation, undo, scouting, and a rival dispatch. A live Messages API check confirmed prompt cache reads.

## 15-second waves

```sh
npm test
npm run balance -- --seeds=8
```

With seeds 1–8, the runner plays 96 varied matches and 24 identical-strategy controls. The 30-second baseline ended in 56 Keep destructions and 40 draws, with a median duration of 22:05. The 15-second build ended in 94 Keep destructions and two draws, with a 20:25 median. Fifty-eight matches finished in 15–25 minutes. The two draws reached the 25-minute cap. Each side won 47 times, and all 24 controls drew with identical Keep health and turret kills.

A second run with `--seed-start=9` produced 90 Keep destructions and six draws across 96 varied matches, with a 17:10 median. Fifty-six finished in 15–25 minutes. All 24 controls drew symmetrically.

The first wave still leaves at eight seconds. The default draft now costs 84 gold per wave, down from 166. Base income provides 135 gold per 15-second cycle. Standard rams still have 90 seconds between deployments, or 60 seconds with Siege doctrine. At minute 19, sudden siege increases structure damage by 35 percentage points per minute. Bombard gains structure damage and recharges in 35 seconds. Keep health rises to 6,000 and its early damage resistance fades over time. Base turret health rises by about 75%, and rebuilt turrets return at 65% health.

The balance results measure scripted matchups. Human match balance and physical phone performance remain to be measured.

## Heroes, fog and angled camera

The [desktop match](heroes-desktop.png) shows an online Engineer in hero-follow mode. The [phone layout](heroes-phone.png) shows a Ranger after casting Piercing Volley. Browser checks exercised two online seats with 170 ms of added round-trip latency, local touch targeting, minimap navigation in army-only mode, and the 2D fallback.

Each mode used seeds 1–6 over all five difficulties. Both runs included 180 varied matches and 30 identical-strategy controls.

| Mode | Median | Decided | Before 20:00 | Overtime | Sudden death | 15–25 minutes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Army only | 20:41 | 180 | 90 | 82 | 8 | 102 |
| Heroes | 21:38 | 180 | 84 | 82 | 14 | 94 |

Every varied match finished decisively, all 30 identical-strategy controls ended with both Keeps falling in sudden death, and neither run reached the 30-minute damage tiebreak. Across varied hero matches, class win rates were Vanguard 53.3%, Ranger 51.1%, Arcanist 48.9%, and Engineer 46.7%, and disabling the opposing hero gave a 78% equal-difficulty win rate (70 of 90).

## Review pass: pacing, hero classes and the general

Structure damage now ramps from 6:00 to 12:00 and Keep vulnerability from 8:00 to 15:00, replacing the 12-minute cliff. With seeds 1–4, army-only varied matches went from a 22:16 median (42 of 120 before 20:00) to 17:09 (64 of 120), with mirror symmetry 1.000 and left/right wins at 50%.

`scripts/balance.ts` ties hero pairings to difficulty pairings, so its class win rates move with the seed count. `npx tsx scripts/hero-matrix.ts --seeds=6` plays every class pairing at equal difficulty (captain, marshal, warlord) on both sides. After tuning, 216 games gave Vanguard 51.4%, Ranger 51.9%, Arcanist 49.1% and Engineer 47.7%. Equal-difficulty hero matches still run long (21:33 median), because evenly matched bots tend to reach sudden death.

A live check of the OpenAI general found the Decisions questionnaire rejected ordinary orders such as "Upgrade the mine", "Push with more footmen" and "what are they doing?". The default OpenAI path now uses Responses structured output with the same rules, validation and repair as the Anthropic path. Clear orders and vague intents ("be aggressive", "counter their archers") are answered without a model call.

## Difficulty ladder

`npx tsx scripts/difficulty-ladder.ts --seeds=12` plays each harder bot against each easier one on both sides (24 games a cell), army-only and with heroes rotated through every class pairing. Before this pass the ladder was flat above Recruit: Captain, Marshal and Warlord beat Scout only 50–54% of the time in army mode, and 42–50% with heroes.

Two causes:

- Each bot draws a plan (swarm, siege or fortress), and in bot play fortress beats swarm and swarm beats siege (swarm beat siege 16 of 16 at Warlord settings). Every level drew its plan blind, so the plan decided more matches than skill did. A new `insight` knob now weights the draw: Marshal and Warlord mostly pick fortress, and Scout leans toward siege. Warlord picks fortress about 89% of the time.
- Counter-building rose with difficulty and over-reacted to the last wave seen. `adaptation`/`anticipation` are now capped at .6/.4 for Captain and above. On its own, this lifted Warlord against Scout from 53% to 83%.

| Harder vs easier | Army before | Army after | Heroes after |
| --- | ---: | ---: | ---: |
| Scout vs Recruit | 88% | 83% | 79% |
| Captain vs Recruit | 96% | 96% | 96% |
| Marshal vs Recruit | 96% | 100% | 100% |
| Warlord vs Recruit | 96% | 100% | 100% |
| Captain vs Scout | 54% | 71% | 58% |
| Marshal vs Scout | 54% | 75% | 88% |
| Warlord vs Scout | 50% | 96% | 88% |
| Marshal vs Captain | 71% | 58% | 71% |
| Warlord vs Captain | 63% | 75% | 75% |
| Warlord vs Marshal | 58% | 75% | 83% |
| Harder side overall | 72.5% | 82.9% | 83.8% |

With heroes before the change, Captain beat Scout 42%, Marshal 50% and Warlord 42%. On seeds 13–24 the harder side won 85.0% in both modes. Marshal against Captain stays the weakest step (58% on seeds 1–12, 63% on 13–24), because fortress against fortress is even at any level.

Equal-difficulty results held: mirror similarity 1.000 and a 50% left/right split in both modes. The varied-match median moved from 17:09 to 17:22 in army mode and from 13:46 to 12:48 with heroes. Over all five levels the hero class matrix gave Vanguard 44.4%, Ranger 51.1%, Arcanist 55.0% and Engineer 49.4% (before: 47.5%, 52.2%, 52.8% and 47.5%).

In bot play the siege plan is much weaker than the other two. Rebalancing its composition weights would make the plan draw matter less.

## New-player playtest

Agent testers played Siegeline in headless Chrome as first-time players: desktop at 1440×900 and an emulated iPhone 14 at 390×664 with touch. They tried Recruit and Captain, heroes on and off, the OpenAI general with plain-language orders, fog, the minimap and the late game. Local matches ran at `?speed=4` to `?speed=10` to reach overtime. Two rounds of four and three testers played about 40 matches.

What the first round hit:

- Every defeat screen said "The enemy Keep has fallen", and the feed read "Rival · The enemy Keep has fallen".
- New players lost on Recruit at 7:30–10:00 while holding 1,000–3,000 unspent gold. They either never upgraded the Keep or upgraded it and left the new wave slots empty. An idle player loses to every difficulty between 7:30 and 9:20 in headless sims.
- Your own turret falling read as a success ("You · Outer Arrow turret falls"), and rebuild blockers appeared only in hover tooltips.
- Nothing warned as the Keep's health drained. The rival Keep read "Fog" all match, so players could not tell whether they were winning.
- The first-match guide never mentioned the general. On phones it said "keys 1–8" and covered the Suggested wave button it described.
- "What should I do next?" quietly queued a Mine. "Counter their cavalry" with no cavalry in sight barely changed the draft. Readbacks began "Next wave in 6s" and then stayed on screen for minutes.
- In sudden death the treasury showed "upkeep −300%". "SUDDEN DEATH" wrapped above the phone clock. The Bombard prompt was hidden under the minimap on phones.

The fixes on `overnight/playtest-fixes` address each of these. Changes include:

- end text written for the viewer's side
- a one-line gold hint ("3 of 9 slots empty — add units or press Suggested wave", "Gold is piling up — upgrade your Keep for more wave slots")
- turret-fall toasts and Keep health alerts at 75%, 50% and 25%
- last-seen rival Keep health
- the scout report pinned in Field dispatch
- a late-game banner
- reasons for denied controls
- a fifth guide step for the general
- advice answers from the live field, and counter orders that say when the target is out of sight
- readbacks stamped with their match time
- push orders that also release formations held at midfield

In the second round, testers saw the hints and acted on them: they upgraded the Keep, filled the new slots and rebuilt turrets after the toast. A tester who followed only the general's advice still had a full-health Keep at 12:58 on Recruit. The other second-round players still lost on Recruit, at 9:09 and 11:03 on desktop and between 7:18 and 10:22 on phone, without damaging the rival Keep. One tester who held eight formations and released them together nearly broke the rival Keep. Default March play lost every time.

Open questions:

- Recruit is still hard for a real beginner.
- The phone match page is about 1.7 screens tall, so the battlefield and the army controls are never on screen together, and the general's order box sits about 700 px below the battlefield.
- The default difficulty is Captain.

## Phones

Matches on a phone are played in landscape. A touch device whose short side is under 500 CSS px counts as a
phone (tablets and desktops keep their layout; `src/client/phone.ts` decides and sets `data-phone` on `<html>`).

- **Upright, in a match:** a full-screen "Rotate your phone" overlay covers everything. Local and server-run
  solo matches hold their clock while it is up, the way they do for a hidden tab; online PvP cannot pause, so
  it only shows the overlay. The lobby stays usable upright and says "Best played in landscape".
- **Starting a match** asks for fullscreen and a landscape lock (Android Chrome honours both; iPhone Safari
  neither, so the overlay is the guarantee). Both end with the match.
- **Landscape HUD** (`src/client/phone.css`): the battlefield is the whole screen. Top strip: your Keep, phase
  and clock, rival Keep. Top-left: treasury, next wave, slot meter and the gold nudge. Bottom-left: March/Hold,
  Release and the abilities. Bottom-right: the hero's skills and Recall. Top-right: minimap, camera buttons,
  Suggested wave, and buttons that open the Army / Keep / Defenses drawer and (in server-general matches) the
  General drawer. The menu button at the top-left holds the guide, sound, music, standing orders and Leave.
  Opening a drawer lifts the camera so the lane stays above it.
- `site.webmanifest` has no `orientation` entry: it would also lock tablets and desktop windows, and the
  match-time lock plus the overlay already cover phones.

## Training Grounds

Eight short scripted lessons, opened from **Training** in the lobby (`src/game/training.ts` holds the
lessons, `src/game/training-run.ts` the step rules shared with the tests, `src/client/training*.ts` the picker,
coach cards and objective tracker): first wave, gold and the Keep, defenses, counters and scouting, hold and
release, abilities, the hero, and a short final exam. Lesson N unlocks when N−1 has a star.

- Lessons start on a fresh 0:00 clock. A lesson that needs a Keep kill stages its structures "as if at 12:00",
  and `createLessonGame` turns that into worn-down enemy HP instead of jumping the clock.
- Any open coach card holds the battle. A step is checked the moment the player acts, so a card can be
  answered without dismissing it first.
- The enemy Keep cannot fall while steps remain: a lesson always reaches its last step.
- Scout is a client-only action; the client reports it as a step signal.
- Three stars means a first-try clear with the Keep above 75%; the result screen says so.

Two DeepSeek testers played the course on desktop and on a landscape phone. Every lesson-breaking bug they hit
(steps that could never complete, cards that let the battle run, early Keep kills skipping steps, the Scout
step finishing itself, the final exam opening at 54% Keep) is fixed and covered by `tests/training.test.ts`.
Still open: the final exam repeats lesson 2's build steps instead of testing counters, hold/release,
abilities and the hero; Rally has no visible effect on screen; "WAVE FULL" on a unit card means "this unit
does not fit" and reads as "the wave is done".

## Graphics pass

Terrain (`terrain.ts`), light/sky/grade (`atmosphere.ts`), castles and turrets (`geometry.ts`,
`structure-fx.ts`), unit miniatures (`geometry.ts`, `figures.ts`) and combat effects (`battle-vfx.ts`).
`quality.ts` picks one light tier for phones in either orientation and narrow windows: no shadow maps, no
fullscreen grade, fewer instances, lower frame cap.

Same bench (local match at 6×, suggested waves, 5 s sample; phone = 844×390 with 4× CPU throttle):

| | before | after |
| --- | --- | --- |
| desktop 1440×900 | 60 fps, ~230 draw calls | 60 fps, ~170 draw calls |
| landscape phone | 60 fps, ~231 draw calls | 60 fps, ~89 draw calls |

Draw calls fell because terrain rocks, markers, keeps, turrets and units now merge into far fewer meshes;
particles, projectiles, banners and flames are pooled `Points` / `InstancedMesh` draws.

## League-style polish pass

Branch `overnight/league-polish` reworks how a match looks and reads, with League of Legends as the bar, and makes the two easiest bots beatable by beginners.

| | |
| --- | --- |
| [Full-screen battle HUD](league-hud.jpg) | [Lobby hero cards](league-lobby.jpg) |
| [Post-match report](league-result.jpg) | [Hold-Tab scoreboard](league-scoreboard.jpg) |
| [Skill hover card](league-tooltip.jpg) | [Landscape phone](league-phone.jpg) |

- **Full-screen desktop HUD** (`desktop.css`) for windows of at least 1100×640: the battlefield fills the window and every control floats over it. The camera frames the lane between the top strip and the console, and army-only play pulls back (×1.3) to keep the lane in view. The lobby also floats over the whole battlefield.
- **Hero bar:** a painted icon for each of the 16 skills (`skill-icons.ts`), with cooldown sweeps, a flash when a skill is ready, a class crest with the level, and a grey battlefield with a respawn countdown while the hero is down. Under 30% health, a red edge pulses.
- **Army console:** icons for unit cards and command abilities. A full wave now reads "No free slot" instead of "Wave full".
- **Readability:** the Kenney unit palette is repainted per team at runtime (`figures.ts`). Before, both armies wore copper cloth that read as Ember. The feed drops hero casts and gains icons. Bounty gold rises by the treasury, right-clicks leave a move or attack ring, and the cursor becomes a sword over an attackable enemy.
- **Announcer** (`announcements.ts`, `announcer.ts`): banners and AI-generated voice lines for first blood, kills, turrets, phases, Keep thresholds, the ultimate unlock, and victory or defeat.
- **Around the match:** a live bot-vs-bot battle behind the title screen, a versus card at the start, lobby hero cards, a match history with the record against each AI level, a hold-Tab scoreboard, hover cards for skills, units and abilities, a Settings dialog with volume buses, a General that folds away until Enter opens it, and a post-match report with a Keep-health chart and a review mode.

### Beginner bots

`npx tsx scripts/newcomer.ts --seeds=16` plays two scripted beginners on both sides of 16 seeds, army-only. One stays idle and never touches the console. The other follows the in-game hints: Suggested wave, the Keep when gold piles up, Weapons or Armor once the wave is full, and a mine when it is cheap.

| Bot | Player | Before: wins · median end | After: wins · median end |
| --- | --- | ---: | ---: |
| Recruit | idle | 0/16 · 8:44 | 0/16 · 17:16 |
| Recruit | hinted | 0/16 · 8:55 | 15/16 · 11:47 |
| Scout | idle | 0/16 · 8:13 | 0/16 · 11:51 |
| Scout | hinted | 0/16 · 8:31 | 6/16 · 19:12 |

The hint-following player had been losing because Recruit reached Keep II at 2:00, took a doctrine and stacked Weapons and Armor, and no hint ever pointed at Weapons or Armor. Bots now take optional pacing settings: a gap between purchases, Keep and forge caps, and switches for doctrine and turret refits. Recruit buys once every 90 s, stops at Keep II and forge 1, never refits turrets or takes a doctrine, and drafts 65% of its slots. Scout buys once every 75 s, stops at Keep II and forge 2, and drafts 70%. The gold hint now also suggests Weapons or Armor.

The army ladder still rises: on seeds 1–8 the harder side won 87.5% of 160 games, Scout beat Recruit 81%, and Captain beat Scout 100%. Marshal against Captain stays at 50%, as it was before this pass. New players start on Recruit, and the lobby remembers the level they choose.

### Newcomer playtest of the polish pass

An agent tester played the new build as a first-time player: the guide, Training lesson 1, an army-only match against Recruit (won by following the hints, and the Keep was never damaged), a Ranger match, Settings, the scoreboard, the report and history, a landscape phone, and 1180 and 1024 px windows. There were no page errors. Its favourites were the announcer and death overlay, the hover cards, and the paced first lesson.

Fixed from its report: unit cards that ran off the console (now a compact 4×2 grid), a review mode that left live-looking controls and a stale banner, the guide opening over the versus card, hover cards covering guide steps, the announcer showing through the scoreboard, the unexplained "Hidden" rival Keep (now "Not in sight", with a fog hint on hover), Suggested wave drafting a wave the treasury could not pay for after a purchase, no hint for gold piling up once everything was bought, map name tags behind the title, and the narrow-window console clipping Repair and Recall.

Still open: a first win against Recruit takes about 15 minutes because Keep armor fades until 15:00, and with heroes on a phone's open Army drawer leaves only a strip of battlefield. Battlefield name tags that would land under the HUD's top strip or console are now hidden.

### Hero depth: gear, skill ranks, the Warden, streaks

| | |
| --- | --- |
| [The Warden, provoked](league-warden.jpg) | [Warden's Blessing claimed](league-blessing.jpg) |
| [Death recap](league-recap.jpg) | [Skill ranks and gear slots](league-ranks.jpg) |

- **Gear** (`HERO_GEAR_SPEC` in `heroes.ts`): Warblade, Bulwark Plate, Striders and Runed Sigil, three ranks each, bought near your gate or while your hero is down, with the same gold as the army. Bots buy by difficulty: Recruit never, Scout to rank I, Captain to rank II.
- **Skill ranks:** a point per level, spent with Shift+Q/W/E or the + badge. Q, W and E go from rank 1 to 4, and the ultimate ranks itself at levels 4, 7 and 10. Ranks replace the old per-level skill scaling, and a point left for 20 s (with a countdown) is spent on the hero's main skill.
- **The Warden** (`warden.ts`, `warden-model.ts`): a neutral crystal guardian behind midfield. It wakes at 3:00, fights only heroes that strike it, and resets if they leave. The side that finishes it gets 60 gold, hero XP and +20% army damage for 90 s. It respawns 2:30 later. Players always see its timer and see its health while it is in sight. Captain and harder heroes contest it.
- **Streaks and shutdowns:** hero kills without dying build a streak, and ending a streak of two or more pays 40 gold per kill past the first, up to 160. The announcer calls sprees, rampages and shutdowns (seven new AI voice lines in total with the Warden calls).
- **Flash:** every hero's blink on D, 4.5 toward the cursor, with a 90 s cooldown. Bots flash away when nearly dead.
- **Death recap:** hero damage carries its source, and the respawn screen shows what dealt the last ten seconds of damage.
- **Ranked ladder** (`rank.ts`): six tiers of four divisions in this browser, with LP scaled by how the bot's level compares with your tier. The lobby shows your rank and the result card the LP swing and any promotion.
- **Also:** gear and bounties on the Tab scoreboard, blessing timers under the clock, violet rings on blessed troops, turning points marked on the report's Keep chart, and Display settings (graphics quality, damage numbers, screen shake).

With heroes on, the newcomer benchmark (`--heroes`, idle hero at the gate) reads Recruit hinted 9/16 and Scout hinted 3/16, against 10/16 and 4/16 before this round; the difference is within seed noise. Two reviews found and fixed: ranged heroes killing the Warden from outside its reach, the Warden's bolt revealing a fogged rival hero, hero motion prediction ignoring Striders, trade kills paying shutdowns from inflated streaks, Ctrl+W (the first rank shortcut) closing the browser tab, and restored older matches losing their skill points.

### Newcomer playtest of hero depth

An agent tester played the gear, ranks, Warden and Flash build as a new player on desktop and a landscape phone. Fixed from its report: Tab stopped opening the scoreboard after clicking a HUD button (focus stayed on the button), touch screens had no way to open the scoreboard (now a Score button in the menu), the rival column blanked when their hero went into fog (it now keeps the last sighting, marked ·), banners covered the top bar, the Warden's health was only on its 3D tag (it now also shows as a chip under the clock while it fights), unspent skill points gave no warning before auto-spending (a countdown now shows, and the delay is 20 s), the phone result card ran off the screen, and touch tooltips mentioned Shift. The report now counts gear ranks bought, the Keep chart has 100%/50% labels and minute ticks for short matches, and battlefield name tags fade while they sit under a HUD control.
