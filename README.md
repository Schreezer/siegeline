# Siegeline

Siegeline is a browser strategy duel. Set a recurring formation, decide when to push, and break the other side's Keep. The Ashenfall Pass battlefield runs in Three.js. The same deterministic 10 Hz simulation powers local rivals, online matches, and headless balance tests.

## Start a battle

Requires Node.js 22.12 or newer.

```sh
npm ci
npm run dev
```

Open **http://localhost:5173**, choose an AI difficulty, and select **Play vs AI**. The five levels are Recruit (Beginner), Scout (Easy), Captain (Normal), Marshal (Hard), and Warlord (Expert). Higher levels react sooner, adapt their formations more often, and use abilities more readily. Recruit and Scout also pace their spending like beginners and stop at Keep II. A first visit starts on Recruit, and the lobby remembers the level you pick. Without an enabled player general, the rival runs in your browser.

Enable **Heroes** in the lobby and pick a hero card to fight alongside your army. Leave it unchecked for army-only play. An invite uses the host's mode and lets the guest pick their own hero. Quick matchmaking pairs players who picked the same mode.

For a friend on the same local network, run the build and start the game server:

```sh
npm run build
npm start
```

Open the app using the host computer's LAN address on port **8787**. Select **Invite a friend**, copy the invite, and open it on the second device. The copied link uses the hostname from the current page, so start from the LAN address when sharing across devices. For two windows on the host computer, use **http://localhost:8787** and open the copied link in a separate window or browser profile. **Quick match** pairs the next two players online. A dropped connection can resume its original seat within 45 seconds.

## Command

Your first match against the AI opens a four-step guide, and the battle waits while it is open. Replay it from the Field guide.

On a desktop or tablet window at least 1100×640, the battlefield fills the screen. Gold, the next wave and the field dispatch sit top-left; the Keeps and clock hang from the top edge; the Army, Keep and Defenses console docks at the bottom; the General and the minimap take the right column. Smaller windows keep the stacked layout, and phones play in landscape (see the [playtest notes](docs/playtest/README.md#phones)).

- **Announcer.** Big moments get a banner and a spoken line: first blood, heroes slain, turrets falling, the first wave, the Warden waking and being claimed, killing sprees, rampages and shutdowns, late game, overtime, sudden death, and either Keep crossing 75, 50 and 25%. Heroes speak too: a line when you pick one in the lobby and a battle cry when an ultimate goes off. All voices are AI-generated (see [CREDITS.md](CREDITS.md)).
- **Hold Tab** for a scoreboard: your Keep, doctrine, upgrades and turrets against whatever your scouts have seen of the rival's.
- **Settings** sets master, effects, announcer and music volume, graphics quality (Auto, High or Low, applied on the next load), damage numbers, screen shake and quick cast. Hover a skill, unit card or ability for its stats.
- **Ranked ladder.** Finished matches move you through Iron, Bronze, Silver, Gold, Platinum and Diamond, four divisions each, 100 LP a division. Beating a stronger AI pays more LP and losing to it costs less; once you outrank a bot, beating it is worth little. Your rank shows in the lobby and the LP swing on the result screen. It is stored in this browser.
- **After the match**, a report compares both sides (Keep damage, turrets, kills, troops, heroes) and charts both Keeps' health over time, marking turret falls, hero kills and Warden claims.

- **Army** changes the draft for the next wave. The first wave leaves at eight seconds, with a new wave every 15 seconds after that. Each unit occupies slots and costs gold at deployment.
- **Hold at midfield** stages your formations. **Release** sends them together. Each formation held at midfield reduces passive income by 10%.
- **Keep** upgrades open troops and slots. Base income is 9 gold per second, rising to 11, 13, and 16 with mine upgrades. At Keep II, choose one doctrine: Swarm, Siege (cheaper sappers with bonus structure damage, and faster rams), or Fortress.
- **Defenses** lets you refit, upgrade, and rebuild turrets. Rebuilds require a safe area, restore 65% health, and end when overtime starts. Destroying a turret pays the attacker about half of what it cost to build and upgrade. Abilities include Rally, Bombard, Repair, and Recall.
- **Scout** reports current sightings. Allied soldiers, standing turrets, the Keep, and your living hero reveal nearby enemies. The minimap shows known landmarks and current sightings. In free camera, drag the battlefield or pan at the edge. In army-only mode, the arrow keys also pan. Alt-drag and middle-drag always pan. Scroll to zoom or click the minimap to jump across the lane.
- **Late pressure.** Troops deal steadily more damage to structures from 6:00, reaching full effect at 12:00. Keeps take 8% of incoming damage until 8:00, 25% at 10:00, and full damage from 15:00. The early game stays safe: a Keep cannot realistically fall before 10:00.
- **20:00 · Overtime.** Waves launch every 10 seconds and all troops move 12% faster for five minutes. Prices per unit drop to about two-thirds and passive gold per minute stays fixed. Bombard is stronger against structures and recharges faster, while Repair restores less.
- **25:00 · Sudden death.** Keeps take 2.5× damage from lost armor, rising by another 0.25× every 10 seconds on top of the structure damage escalation. Waves stay at 10 seconds.
- **30:00 · Damage tiebreak.** If both Keeps stand, whoever dealt more damage to the enemy Keep wins. The result shows both totals and awards a tie only if the scores are equal.

### Heroes

Vanguard leads the frontline, Ranger fights from range, Arcanist hits clusters, and Engineer supports fortifications. Right-click or tap open ground to move, or right-click/tap a visible enemy hero or unit to focus-attack them (chasing until in range). You can also hold the arrow keys or click and drag the battlefield while following your hero. Basic attacks fire automatically when not focusing a target. Use **Q**, **W**, **E**, and **R** or the four skill buttons, then click or tap to cast; casting out of range walks into range before firing. Toggle **Quick cast** to cast Q/W/E/R immediately at the cursor.

Press **D** (or the Flash button) to **Flash**: blink up to 4.5 toward the cursor, or along your path, on a 90-second cooldown. Press **B** or click **Recall** to channel for 4 seconds and return to your gate (cancelled by damage or new commands). Heroes regenerate rapidly near their Keep, recover slowly after 5 seconds out of combat, respawn at their gate, and gain an 8-second speed boost after respawning or recalling (cleared on dealing or taking damage). Press **F** or use the camera button to toggle follow.

**Skill ranks.** Each level gives a skill point. Spend it with **Shift+Q/W/E** or the **+** badge above a skill to raise that skill's rank (up to 4): each rank adds 6% skill power and trims the cooldown by 3%. The ultimate ranks up by itself at levels 4, 7 and 10. A point left unspent for 12 seconds goes to your hero's main skill. Skill power no longer grows with level; ranks carry it.

**Gear.** Four item slots sit under the skills: Warblade (+12% attack damage a rank), Bulwark Plate (+10% max health), Striders (+7% move speed) and Runed Sigil (+10% skill power). Each item has three ranks. The shop is open near your gate and while your hero waits to respawn, and gear costs the same gold as your army, so every rank is a smaller wave. The slots glow when the shop is open and you can pay. Captain and harder AIs buy gear too. Recruit never does, and Scout stops at rank I.

**The Warden.** At 3:00 a neutral crystal guardian wakes beside midfield, on the far side of the lane. It ignores heroes until one strikes it, then fires at whoever provoked it, and it heals if they walk away. Right-click it or hit it with skills. The side that finishes it gets 60 gold, 150 hero XP and the Warden's Blessing: 20% more army damage for 90 seconds, shown as a timer under the clock. It wakes again 2:30 after it falls. Its timer is public; its health shows only while it is in sight. Captain and harder AI heroes contest it.

**Streaks.** Each hero kill without dying adds to a streak. A hero on a streak is worth more: killing one with two or more kills pays 40 bonus gold per kill past the first, up to 160. The scoreboard shows both bounties.

Turrets punish dives behind the front line. The Gate turret protects the Keep from direct hero damage until it falls or sudden death starts.

Continue using the Army, Keep, and Defenses tabs and the typed or voice general while controlling your hero.

## General orders

Use `.env.example` as the template for `.env` and restart the server after changing it. Both keys stay on the server.

- OpenAI is the default. Set `OPENAI_API_KEY`. The general uses the Responses API with strict JSON-schema output; `OPENAI_GENERAL_MODEL` defaults to `gpt-6-luna`. Set `OPENAI_GENERAL_MODE=decisions` to use the older OpenAI Decisions questionnaire instead, which reads `OPENAI_DECISIONS_MODEL`.
- Set `GENERAL_PROVIDER=anthropic` and `ANTHROPIC_API_KEY` to use Anthropic instead. `ANTHROPIC_GENERAL_MODEL` and `ANTHROPIC_SCOUT_MODEL` both default to `claude-haiku-5-5`.

The server answers explicit candidate orders and vague intents without a model call, then sends the remaining requests to the selected provider with the live field and validates the returned standing order. The game generates its own confirmation from the validated plan. A missing key for the selected provider leaves manual play available.

Try “Field four archers and one shieldbearer, hold at midfield, and release once two waves are there.” The console displays the validated readback. Standing orders begin on the next wave. A new order only changes what it names: rules are added to the standing ones, and "clear the queue", "drop all rules" or "cancel orders" remove them. Undo steps back through the last five orders and their draft settings. Purchases already completed, deployed units, and released formations retain their battlefield effect.

Optionally set `ANTHROPIC_RIVAL_MODEL` with `ANTHROPIC_API_KEY`, or `OPENAI_RIVAL_MODEL` with `OPENAI_API_KEY`, for a rival that adjusts its standing plan and comments on the fight periodically. Anthropic takes precedence when both are configured, and the setting is independent of the player provider. The selected scripted difficulty handles tactics and provides a fallback on API failure.

### Voice orders

In a match with the general enabled, hold **V** outside a text field or press and hold the microphone button. Allow microphone access if prompted, speak, then release. Edit the transcript in the order box and send it when ready. You can still type an order there.

Use `localhost` or HTTPS so the browser can access the microphone. With `OPENAI_API_KEY` set, Siegeline sends the recording to OpenAI for transcription when you release the button. `OPENAI_TRANSCRIPTION_MODEL` defaults to `gpt-transcribe`. The recording is limited to 12 seconds, and the general receives the transcript only when you send it. [OpenAI file transcription](https://developers.openai.com/api/docs/guides/speech-to-text)

When there is no OpenAI key, supported browsers can use their own speech recognition service. You can type in the same field in either mode. [Web Speech API](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition)

### Compare the generals

With `OPENAI_API_KEY` set, run `npm run benchmark:generals -- /path/to/baseline-checkout`. Use `e28a9c3` with its Node.js dependencies installed to reproduce the baseline. The runner sends the same 11 orders to both versions and reports exact plan matches, errors, and median and p95 latency for completed responses.

## Development

```sh
npm run check
npm test
npm run balance -- --seeds=8
npm run balance -- --seeds=8 --heroes
npx tsx scripts/newcomer.ts --seeds=16
```

`scripts/newcomer.ts` plays an idle player and one who follows the in-game hints against the easy bots, to keep Recruit and Scout beatable by beginners.

In the Vite dev server, add `?speed=N` (up to 40) to the URL to run a local vs-AI battle N times faster, which makes overtime and sudden death reachable in a few minutes. Production builds ignore it.

See [CREDITS.md](CREDITS.md) for asset licenses and the [local playtest notes](docs/playtest/README.md) for screenshots and results.

## Hosting

### Cloudflare Workers

The hosted arena uses Cloudflare Static Assets and one SQLite-backed Durable Object per room. Enter the arena invite code before creating a room, joining a friend's room, using quick match, or starting a solo game. A friend needs both your room link and the arena invite code.

To run the Worker locally, copy [.dev.vars.example](.dev.vars.example) to the ignored `.dev.vars` file and fill in the values. Then run:

```sh
npm run build
npm run dev:worker
```

Deploy to the account's `workers.dev` subdomain. For a first deployment, supply both secrets from a private JSON or dotenv file outside the repository using `wrangler deploy --secrets-file <file>`. Use `SIEGE_INVITE_CODE` for the arena access code and `OPENAI_API_KEY` for the general and voice transcription. Later deployments can reuse the saved secrets.

```sh
npx wrangler secret put SIEGE_INVITE_CODE
npx wrangler secret put OPENAI_API_KEY
```

Enter the new value at Wrangler's prompt. Use at least eight randomly chosen letters and digits. Rotating the code invalidates old access cookies. Anyone with an old cookie then enters the new code. A friend opening a room link or typing its room code gets a pass for that one room without the arena code; it cannot open other matches.

On Workers, solo games run in their room on the server. Waiting and finished rooms can hibernate. An active match pauses when both players disconnect and allows 45 seconds to reconnect before it ends. The server checkpoints active matches every five seconds. Recovery after an infrastructure restart can roll back up to that checkpoint.

To smoke-test a Worker, run `npx tsx --env-file=.dev.vars scripts/smoke-worker.ts http://localhost:8787 --idle`. Add `--general` to submit a live AI order using the configured API key.

### Node server

For an external playtest, run the built app and its WebSocket endpoint together on a Node host behind a TLS reverse proxy. Set the public origin in `SIEGE_ALLOWED_ORIGINS` if the proxy changes the request host. Start with a single instance since rooms and reconnect state live in memory. Public sharing needs a host and hostname plus the owner's decision on enabling model calls and their spending limit.

## License

The code is released under the [MIT License](LICENSE). Third-party art, audio and fonts under `public/assets/` keep their own licenses (CC0, OFL and the pack notices), listed in [CREDITS.md](CREDITS.md).
