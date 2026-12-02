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

The zips were obtained through the official Kenney pack pages' Download buttons on 2026-11-30. The installed GLBs were repacked only to embed their original `Models/GLB format/Textures/colormap.png` texture into each binary GLB, making every installed GLB self-contained. No geometry, animation, material, or texture artwork was changed.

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
