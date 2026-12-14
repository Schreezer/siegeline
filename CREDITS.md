# Third-party asset credits

Sources and verification dates are listed by pack. This file covers every third-party asset currently stored under `public/assets/`.

## License texts included in this repository

- CC0 1.0 Universal full legal text: `public/assets/licenses/CC0-1.0.txt`
- Kenney pack notices: `public/assets/licenses/kenney-*.txt`
- Quaternius RPG Character Pack notice: `public/assets/licenses/quaternius-rpg-characters-license.txt`
- SIL Open Font License 1.1 for Cinzel: `public/assets/fonts/OFL-Cinzel.txt`
- SIL Open Font License 1.1 for Alegreya Sans: `public/assets/fonts/OFL-AlegreyaSans.txt`

## Kenney 3D models

License: [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/). The official pack pages identify the license as "Creative Commons CC0"; Kenney's [support page](https://kenney.nl/support) states that its asset-page downloads are public-domain/CC0, commercial use is allowed, and attribution is not required. Credit is nevertheless given here.

The zips were obtained through the official Kenney pack pages' Download buttons on 2026-11-30. The installed GLBs were repacked only to embed their original `Models/GLB format/Textures/colormap.png` texture into each binary GLB, making every installed GLB self-contained. No geometry, animation, material, or texture artwork was changed. At runtime the client repaints the unit palette's cloth swatches in each team's colour; the files themselves are unchanged.

| Installed file | Exact original file in official zip | Official source pack | License |
| --- | --- | --- | --- |
| `public/assets/models/units/archer.glb` | `Models/GLB format/character-archer.glb` | [Kenney Mini Forest 1.0](https://kenney.nl/assets/mini-forest) | CC0 1.0 |
| `public/assets/models/units/knight.glb` | `Models/GLB format/character-human.glb` | [Kenney Mini Dungeon 2.0](https://kenney.nl/assets/mini-dungeon) | CC0 1.0 |
| `public/assets/models/units/orc-raider.glb` | `Models/GLB format/character-orc.glb` | [Kenney Mini Dungeon 2.0](https://kenney.nl/assets/mini-dungeon) | CC0 1.0 |
| `public/assets/models/weapons/bow.glb` | `Models/GLB format/weapon-bow.glb` | [Kenney Mini Forest 1.0](https://kenney.nl/assets/mini-forest) | CC0 1.0 |
| `public/assets/models/weapons/sword.glb` | `Models/GLB format/weapon-sword.glb` | [Kenney Mini Dungeon 2.0](https://kenney.nl/assets/mini-dungeon) | CC0 1.0 |
| `public/assets/models/weapons/shield-round.glb` | `Models/GLB format/shield-round.glb` | [Kenney Mini Dungeon 2.0](https://kenney.nl/assets/mini-dungeon) | CC0 1.0 |
| `public/assets/models/environment/tree.glb` | `Models/GLB format/tree.glb` | [Kenney Mini Forest 1.0](https://kenney.nl/assets/mini-forest) | CC0 1.0 |
| `public/assets/models/environment/tree-high.glb` | `Models/GLB format/tree-high.glb` | [Kenney Mini Forest 1.0](https://kenney.nl/assets/mini-forest) | CC0 1.0 |
| `public/assets/models/environment/rocks-low.glb` | `Models/GLB format/rocks-low.glb` | [Kenney Mini Forest 1.0](https://kenney.nl/assets/mini-forest) | CC0 1.0 |
| `public/assets/models/props/tent.glb` | `Models/GLB format/tent.glb` | [Kenney Mini Forest 1.0](https://kenney.nl/assets/mini-forest) | CC0 1.0 |
| `public/assets/models/props/flag.glb` | `Models/GLB format/flag.glb` | [Kenney Mini Forest 1.0](https://kenney.nl/assets/mini-forest) | CC0 1.0 |
| `public/assets/models/props/barrel.glb` | `Models/GLB format/barrel.glb` | [Kenney Mini Dungeon 2.0](https://kenney.nl/assets/mini-dungeon) | CC0 1.0 |
| `public/assets/models/props/chest.glb` | `Models/GLB format/chest.glb` | [Kenney Mini Dungeon 2.0](https://kenney.nl/assets/mini-dungeon) | CC0 1.0 |
| `public/assets/models/props/wall.glb` | `Models/GLB format/wall.glb` | [Kenney Mini Dungeon 2.0](https://kenney.nl/assets/mini-dungeon) | CC0 1.0 |

Pack license copies:

- `public/assets/licenses/kenney-mini-forest-license.txt`
- `public/assets/licenses/kenney-mini-dungeon-license.txt`

## Quaternius hero characters

License: [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/). The primary [Quaternius RPG Character Pack](https://quaternius.com/packs/rpgcharacters.html) page identifies the pack license as CC0 and describes the characters as rigged, animated, textured, and free for personal and commercial projects. The downloaded archive was the author-published [LowPoly RPG Characters](https://opengameart.org/content/lowpoly-rpg-characters) upload by `quaternius`, which is also marked CC0. The archive's license notice is included with normalized whitespace in `public/assets/licenses/quaternius-rpg-characters-license.txt`.

Archive provenance: `https://opengameart.org/sites/default/files/rpg_characters_-_nov_2020.zip`, SHA-256 `5399e0cfaf313ff362455de4086488d093465434b1b93b0ced649f3773a15fd7`, downloaded and verified on 2026-12-02. The installed GLBs were exported locally with Blender 5.2.1 from the unmodified `.blend` files below, with their original textures embedded. The conversion kept only the four gameplay clips listed for each hero. Geometry, UVs, rig definitions, animation curves, and texture artwork were not edited; legacy Diffuse shader nodes were translated to equivalent Principled base-color materials only so the original textures would survive glTF export. The role-specific hats, shields, goggles, packs, tools, and team-color accents added at runtime in `src/client/hero-art.ts` are original procedural geometry, not downloaded artwork.

| Installed file | Exact original file in author-published zip | Hero use | Retained clips | License |
| --- | --- | --- | --- | --- |
| `public/assets/models/heroes/vanguard.glb` | `RPG Characters - Nov 2020/Blends/Warrior.blend` | Vanguard | `Idle_Weapon`, `Run_Weapon`, `Sword_AttackFast`, `Death` | CC0 1.0 |
| `public/assets/models/heroes/ranger.glb` | `RPG Characters - Nov 2020/Blends/Ranger.blend` | Ranger | `Idle_Weapon`, `Run_Holding`, `Bow_Attack_Shoot`, `Death` | CC0 1.0 |
| `public/assets/models/heroes/arcanist.glb` | `RPG Characters - Nov 2020/Blends/Wizard.blend` | Arcanist | `Idle_Weapon`, `Run_Weapon`, `Spell1`, `Death` | CC0 1.0 |
| `public/assets/models/heroes/engineer.glb` | `RPG Characters - Nov 2020/Blends/Monk.blend` | Engineer | `Idle`, `Run`, `Attack`, `Death` | CC0 1.0 |

Pack license copy:

- `public/assets/licenses/quaternius-rpg-characters-license.txt`

## Kenney audio cues

License: [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/). These OGG files are verbatim copies from the official Kenney zips, renamed only for game-event clarity.

| Installed file | Exact original file in official zip | Official source pack | License |
| --- | --- | --- | --- |
| `public/assets/audio/ui/click.ogg` | `Audio/click1.ogg` | [Kenney UI Audio](https://kenney.nl/assets/ui-audio) | CC0 1.0 |
| `public/assets/audio/combat/armor-hit.ogg` | `Audio/impactPlate_heavy_000.ogg` | [Kenney Impact Sounds 1.0](https://kenney.nl/assets/impact-sounds) | CC0 1.0 |
| `public/assets/audio/combat/building-hit.ogg` | `Audio/impactWood_medium_000.ogg` | [Kenney Impact Sounds 1.0](https://kenney.nl/assets/impact-sounds) | CC0 1.0 |
| `public/assets/audio/economy/coins.ogg` | `Audio/handleCoins.ogg` | [Kenney RPG Audio](https://kenney.nl/assets/rpg-audio) | CC0 1.0 |
| `public/assets/audio/events/wave-bell.ogg` | `Audio/impactBell_heavy_000.ogg` | [Kenney Impact Sounds 1.0](https://kenney.nl/assets/impact-sounds) | CC0 1.0 |
| `public/assets/audio/events/victory.ogg` | `Audio/Pizzicato jingles/jingles_PIZZI01.ogg` | [Kenney Music Jingles](https://kenney.nl/assets/music-jingles) | CC0 1.0 |
| `public/assets/audio/events/defeat.ogg` | `Audio/Steel jingles/jingles_STEEL00.ogg` | [Kenney Music Jingles](https://kenney.nl/assets/music-jingles) | CC0 1.0 |

Pack license copies:

- `public/assets/licenses/kenney-ui-audio-license.txt`
- `public/assets/licenses/kenney-rpg-audio-license.txt`
- `public/assets/licenses/kenney-impact-sounds-license.txt`
- `public/assets/licenses/kenney-music-jingles-license.txt`

## Combat and music audio (added 2026-12-05)

License: [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/) for every file below. Commercial use is allowed without payment or attribution; credit is given here anyway. The full CC0 legal text is already included at `public/assets/licenses/CC0-1.0.txt`. Each source page was opened and its licence checked on 2026-12-05.

Processing: source files were trimmed to the useful attack or decay, faded to avoid clicks, mixed where a cue layers several sources, converted to Ogg Vorbis (mono, 44.1 kHz, 96 kbps for effects), renamed for game events, and copied into `public/assets/audio/`. The two music beds were crossfaded end-to-start and encoded as stereo 80 kbps Ogg Vorbis so they loop without a seam. No source recording was otherwise altered.

### Kenney packs

| Installed file | Exact original file in official zip | Official source pack | License |
| --- | --- | --- | --- |
| `public/assets/audio/combat/melee-hit-1.ogg` | `Audio/impactSoft_medium_000.ogg` | [Kenney Impact Sounds 1.0](https://kenney.nl/assets/impact-sounds) | CC0 1.0 |
| `public/assets/audio/combat/melee-hit-2.ogg` | `Audio/impactPunch_medium_001.ogg` | [Kenney Impact Sounds 1.0](https://kenney.nl/assets/impact-sounds) | CC0 1.0 |
| `public/assets/audio/combat/melee-hit-3.ogg` | `Audio/impactPlate_light_002.ogg` | [Kenney Impact Sounds 1.0](https://kenney.nl/assets/impact-sounds) | CC0 1.0 |
| `public/assets/audio/combat/arrow-hit-3.ogg` | `Audio/impactWood_light_000.ogg` | [Kenney Impact Sounds 1.0](https://kenney.nl/assets/impact-sounds) | CC0 1.0 |
| `public/assets/audio/combat/death-1.ogg` | `Audio/impactSoft_heavy_000.ogg` mixed with `Audio/cloth-heavy.wav` (RPG Sound Pack) | [Kenney Impact Sounds 1.0](https://kenney.nl/assets/impact-sounds) | CC0 1.0 |
| `public/assets/audio/combat/death-2.ogg` | `Audio/impactSoft_heavy_002.ogg` mixed with `Audio/dropLeather.ogg` | [Kenney Impact Sounds 1.0](https://kenney.nl/assets/impact-sounds) | CC0 1.0 |
| `public/assets/audio/combat/hoof-1.ogg` | `Audio/footstep_concrete_001.ogg` | [Kenney Impact Sounds 1.0](https://kenney.nl/assets/impact-sounds) | CC0 1.0 |
| `public/assets/audio/combat/hoof-2.ogg` | `Audio/footstep_concrete_003.ogg` | [Kenney Impact Sounds 1.0](https://kenney.nl/assets/impact-sounds) | CC0 1.0 |
| `public/assets/audio/combat/hoof-3.ogg` | `Audio/footstep_wood_002.ogg` | [Kenney Impact Sounds 1.0](https://kenney.nl/assets/impact-sounds) | CC0 1.0 |
| `public/assets/audio/combat/ram-impact-1.ogg` | `Audio/impactWood_heavy_001.ogg` | [Kenney Impact Sounds 1.0](https://kenney.nl/assets/impact-sounds) | CC0 1.0 |
| `public/assets/audio/combat/ram-impact-2.ogg` | `Audio/impactWood_heavy_003.ogg` | [Kenney Impact Sounds 1.0](https://kenney.nl/assets/impact-sounds) | CC0 1.0 |
| `public/assets/audio/combat/mortar-fire-1.ogg` | `Audio/impactMining_002.ogg` | [Kenney Impact Sounds 1.0](https://kenney.nl/assets/impact-sounds) | CC0 1.0 |
| `public/assets/audio/combat/mortar-blast-1.ogg` | `Audio/impactWood_heavy_000.ogg` + `Audio/impactMetal_heavy_001.ogg` | [Kenney Impact Sounds 1.0](https://kenney.nl/assets/impact-sounds) | CC0 1.0 |
| `public/assets/audio/combat/mortar-blast-2.ogg` | `Audio/impactWood_heavy_002.ogg` + `Audio/impactMining_004.ogg` + `Audio/impactGlass_light_002.ogg` | [Kenney Impact Sounds 1.0](https://kenney.nl/assets/impact-sounds) | CC0 1.0 |
| `public/assets/audio/combat/turret-destroyed-1.ogg` | `Audio/impactGlass_heavy_000.ogg` + `Audio/impactWood_heavy_000.ogg` + `Audio/impactMining_003.ogg` | [Kenney Impact Sounds 1.0](https://kenney.nl/assets/impact-sounds) | CC0 1.0 |
| `public/assets/audio/combat/turret-destroyed-2.ogg` | `Audio/impactWood_heavy_004.ogg` + `Audio/impactMining_001.ogg` + `Audio/impactMetal_heavy_003.ogg` | [Kenney Impact Sounds 1.0](https://kenney.nl/assets/impact-sounds) | CC0 1.0 |
| `public/assets/audio/combat/keep-hit-1.ogg` | `Audio/impactPlate_heavy_000.ogg` | [Kenney Impact Sounds 1.0](https://kenney.nl/assets/impact-sounds) | CC0 1.0 |
| `public/assets/audio/combat/keep-hit-2.ogg` | `Audio/impactMetal_heavy_002.ogg` | [Kenney Impact Sounds 1.0](https://kenney.nl/assets/impact-sounds) | CC0 1.0 |
| `public/assets/audio/combat/magic-hit-1.ogg` | `Audio/glass_003.ogg` | [Kenney Interface Sounds](https://kenney.nl/assets/interface-sounds) | CC0 1.0 |
| `public/assets/audio/combat/magic-hit-2.ogg` | `Audio/glass_006.ogg` | [Kenney Interface Sounds](https://kenney.nl/assets/interface-sounds) | CC0 1.0 |
| `public/assets/audio/combat/frost-hit-1.ogg` | `Audio/glass_001.ogg` | [Kenney Interface Sounds](https://kenney.nl/assets/interface-sounds) | CC0 1.0 |
| `public/assets/audio/combat/frost-hit-2.ogg` | `Audio/glass_004.ogg` | [Kenney Interface Sounds](https://kenney.nl/assets/interface-sounds) | CC0 1.0 |
| `public/assets/audio/events/low-keep.ogg` | `Audio/bong_001.ogg` | [Kenney Interface Sounds](https://kenney.nl/assets/interface-sounds) | CC0 1.0 |
| `public/assets/audio/hero/engineer-cast.ogg` | `Audio/metalPot1.ogg` + `Audio/creak1.ogg` | [Kenney RPG Audio](https://kenney.nl/assets/rpg-audio) | CC0 1.0 |
| `public/assets/audio/events/level-up.ogg` | `Audio/Pizzicato jingles/jingles_PIZZI10.ogg` | [Kenney Music Jingles](https://kenney.nl/assets/music-jingles) | CC0 1.0 |

Pack licence copies: `public/assets/licenses/kenney-impact-sounds-license.txt`, `public/assets/licenses/kenney-interface-sounds-license.txt`, `public/assets/licenses/kenney-rpg-audio-license.txt`, `public/assets/licenses/kenney-music-jingles-license.txt`.

### OpenGameArt packs

| Installed file | Exact original file in author zip | Source page | Author | License |
| --- | --- | --- | --- | --- |
| `public/assets/audio/combat/arrow-hit-1.ogg` | `RPG Sound Pack/inventory/chainmail1.wav` | [RPG Sound Pack](https://opengameart.org/content/rpg-sound-pack) | artisticdude | CC0 1.0 |
| `public/assets/audio/combat/arrow-hit-2.ogg` | `RPG Sound Pack/inventory/chainmail2.wav` | [RPG Sound Pack](https://opengameart.org/content/rpg-sound-pack) | artisticdude | CC0 1.0 |
| `public/assets/audio/combat/death-1.ogg` | `RPG Sound Pack/inventory/cloth-heavy.wav` (layer) | [RPG Sound Pack](https://opengameart.org/content/rpg-sound-pack) | artisticdude | CC0 1.0 |
| `public/assets/audio/hero/vanguard-cast.ogg` | `RPG Sound Pack/battle/sword-unsheathe2.wav` + `battle/swing3.wav` | [RPG Sound Pack](https://opengameart.org/content/rpg-sound-pack) | artisticdude | CC0 1.0 |
| `public/assets/audio/hero/arcanist-cast.ogg` | `RPG Sound Pack/battle/spell.wav` | [RPG Sound Pack](https://opengameart.org/content/rpg-sound-pack) | artisticdude | CC0 1.0 |
| `public/assets/audio/combat/turret-arrow-1.ogg` | `battle_sound_effects/Bow.wav` | [Battle Sound Effects](https://opengameart.org/content/battle-sound-effects) | artisticdude (submitted by Ogrebane) | CC0 1.0 (item also offers CC-BY/GPL; this use relies on its CC0 option) |
| `public/assets/audio/combat/turret-arrow-2.ogg` | `battle_sound_effects/swish_3.wav` | [Battle Sound Effects](https://opengameart.org/content/battle-sound-effects) | artisticdude (submitted by Ogrebane) | CC0 1.0 (item also offers CC-BY/GPL; this use relies on its CC0 option) |
| `public/assets/audio/hero/ranger-cast.ogg` | `battle_sound_effects/Bow.wav` + `battle_sound_effects/swish_2.wav` | [Battle Sound Effects](https://opengameart.org/content/battle-sound-effects) | artisticdude (submitted by Ogrebane) | CC0 1.0 (item also offers CC-BY/GPL; this use relies on its CC0 option) |
| `public/assets/audio/events/wave-horn.ogg` | `theircoming3.ogg` | [Their Coming (generic horn sound)](https://opengameart.org/content/their-coming-generic-horn-sound) | StumpyStrust | CC0 1.0 |
| `public/assets/audio/music/battle.ogg` | `battleThemeA.mp3` | [Battle Theme A](https://opengameart.org/content/battle-theme-a) | cynicmusic | CC0 1.0 |
| `public/assets/audio/music/tense.ogg` | `battleThemeB.mp3` | [Battle Theme B (for RPG)](https://opengameart.org/content/battle-theme-b-for-rpg) | cynicmusic | CC0 1.0 |

## Announcer voice (added 2026-12-14)

The twenty-one lines in `public/assets/audio/announcer/` are AI-generated speech, not a recording of a person. They were produced with OpenAI's `gpt-4o-mini-tts` model (voice `onyx`) from short scripted lines ("First blood!", "Enemy turret destroyed.", and so on), then processed with FFmpeg (a bass shelf, a short echo, loudness normalisation) and encoded as Ogg Opus. Under OpenAI's terms the output belongs to the project; OpenAI's usage policies ask that players be told the voice is AI-generated, which this note does.

## Hero voices (added 2026-12-14)

The eight lines in `public/assets/audio/heroes-voice/` (a pick quote and an ultimate battle cry for each hero) are AI-generated speech from the same `gpt-4o-mini-tts` model, with one voice per hero: `ash` for Aldric Vowshield, `nova` for Mira Thornwake, `shimmer` for Sera Nyx and `verse` for Brass Tessel. They were loudness-normalised with FFmpeg and encoded as Ogg Opus. They are not recordings of any person.

## Fonts

License: [SIL Open Font License 1.1](https://openfontlicense.org/). Font binaries are verbatim copies from the commit-pinned primary `google/fonts` URLs below, renamed only for simpler web paths. The required OFL text is stored beside each family.

| Installed file | Exact downloaded primary source | Copyright / license | License copy |
| --- | --- | --- | --- |
| `public/assets/fonts/cinzel-variable.ttf` | `https://raw.githubusercontent.com/google/fonts/45071f07c63e863a539442ef3562b71ab1f147a6/ofl/cinzel/Cinzel%5Bwght%5D.ttf` | Copyright 2020 The Cinzel Project Authors; OFL 1.1 | `public/assets/fonts/OFL-Cinzel.txt` |
| `public/assets/fonts/OFL-Cinzel.txt` | `https://raw.githubusercontent.com/google/fonts/45071f07c63e863a539442ef3562b71ab1f147a6/ofl/cinzel/OFL.txt` | OFL 1.1 text | same file |
| `public/assets/fonts/alegreya-sans-regular.ttf` | `https://raw.githubusercontent.com/google/fonts/414832ad3de91ca90fbea0d6cbf4aafa2ecc7804/ofl/alegreyasans/AlegreyaSans-Regular.ttf` | Copyright 2013 The Alegreya Sans Project Authors; OFL 1.1 | `public/assets/fonts/OFL-AlegreyaSans.txt` |
| `public/assets/fonts/alegreya-sans-bold.ttf` | `https://raw.githubusercontent.com/google/fonts/414832ad3de91ca90fbea0d6cbf4aafa2ecc7804/ofl/alegreyasans/AlegreyaSans-Bold.ttf` | Copyright 2013 The Alegreya Sans Project Authors; OFL 1.1 | `public/assets/fonts/OFL-AlegreyaSans.txt` |
| `public/assets/fonts/OFL-AlegreyaSans.txt` | `https://raw.githubusercontent.com/google/fonts/b39cbbbbe16d82ef4ff19b950ddd5519541be8c5/ofl/alegreyasans/OFL.txt` | OFL 1.1 text | same file |

Upstream font references:

- Cinzel: [google/fonts `ofl/cinzel`](https://github.com/google/fonts/tree/main/ofl/cinzel), [NDISCOVER/Cinzel](https://github.com/NDISCOVER/Cinzel)
- Alegreya Sans: [google/fonts `ofl/alegreyasans`](https://github.com/google/fonts/tree/main/ofl/alegreyasans), [huertatipografica/Alegreya-Sans](https://github.com/huertatipografica/Alegreya-Sans)
