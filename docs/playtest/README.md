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
