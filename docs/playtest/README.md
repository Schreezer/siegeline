# Siegeline local playtest

The production build was exercised in Chromium on a desktop viewport and with iPhone 14 touch emulation at 390 CSS pixels. The battlefield used WebGL and loaded the bundled models, fonts, and audio.

- [Lobby](lobby.png)
- [Click-only battle](battle-desktop.png)
- [Touch layout](battle-phone.png)
- [Online battle from a shared invite](multiplayer.png)
- [Anthropic standing order applied at deployment](general-order.png)
- [Anthropic rival dispatch](rival-general.png)

The desktop playtest changed the wave draft, upgraded the mine, queued a conditional hold, aimed Bombard, undid a standing order, and decoded the bundled audio cues. The touch run checked Army and Defenses tabs, Hold, Zoom, and page width. Two separate Chromium profiles exercised invite copying, room joining, draft isolation, refresh and resume, forfeits, and quick match. The Anthropic run exercised a live standing order, next-wave activation, undo, scouting, and a rival dispatch. A live Messages API check confirmed prompt cache reads.

## Balance sample

```sh
npm test
npm run balance -- --seeds=8
```

The run covers 120 matches, including 96 with distinct strategy seeds and 24 mirror controls. The varied matches had a median duration of 22:05. Fifty-six ended in Keep destruction and forty drew. Both sides split decisive wins evenly. The identical-strategy controls had matching end states for Keep health and turret kills.

These results measure scripted matchups. Human match balance and physical phone performance remain to be measured.
