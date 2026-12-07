<p align="center">
  <img src="media/title.png" width="579" alt="Luck Laid Bare">
  <br><br>
  <img src="media/flipbook.webp" width="830" alt="Every distinct die in the game, one after another">
</p>

Most dice in Kingdom Come: Deliverance II are weighted, and the game never tells you how. This mod puts each die's six faces in its item description, with the chance of rolling each one, taken straight from the game's own data.

Download it from [Nexus Mods](https://www.nexusmods.com/kingdomcomedeliverance2/mods/492).

<img src="media/presets.png" width="113" alt="Presets">

<img src="media/percentages_name.png" width="138" alt="Percentages"><br>
Each face's chance to the nearest percent. The likeliest faces glow, and faces that can't land are greyed out.<br>
<img src="media/percentages.png" width="501" alt="The Favourable die in the Percentages preset">

<img src="media/bars_name.png" width="50" alt="Bars"><br>
Each face's chance as a bar; the tick marks a fair die's 17%.<br>
<img src="media/bars.png" width="477" alt="The Favourable die in the Bars preset">

<img src="media/tallies_name.png" width="75" alt="Tallies"><br>
Chalk tally marks, one stroke for about every 6%.<br>
<img src="media/tallies.png" width="477" alt="The Favourable die in the Tallies preset">

<img src="media/sizes_name.png" width="57" alt="Sizes"><br>
No numbers. Less likely faces are drawn smaller.<br>
<img src="media/sizes.png" width="477" alt="The Favourable die in the Sizes preset">

<img src="media/sizes_glow_name.png" width="123" alt="Sizes Glow"><br>
Sizes, with the likeliest faces glowing.<br>
<img src="media/sizes_glow.png" width="477" alt="The Favourable die in the Sizes Glow preset">

<img src="media/installation.png" width="178" alt="Installation"><br>
Install one preset with Vortex, or extract it into `KingdomComeDeliverance2\Mods\` (create the Mods folder if it doesn't exist). Only one preset can be installed at a time.

<img src="media/uninstallation.png" width="223" alt="Uninstallation"><br>
Delete the `luck_laid_bare` folder from `KingdomComeDeliverance2\Mods\`.

<img src="media/compatibility.png" width="213" alt="Compatibility"><br>
Works with anything that doesn't change dice descriptions. Built for game version 1.5.

<img src="media/source.png" width="109" alt="Source"><br>
Everything is built from the game files with [Bun](https://bun.com). Run `bun install` once for Bun's type declarations; nothing else is installed.

| Command | Does |
| --- | --- |
| `bun run extract` | Reads the dice, their descriptions and icons, the faces that show artwork, and the fonts the mod draws in, from the installed game (`KCD2` in `.env`) into `assets/`, and cuts each die's patches of surface texture |
| `bun run build` | Renders every preset and packs one mod per preset into `dist/` |
| `bun run media` | Renders the images on this page and the Nexus gallery |
| `bun run verify` | Type-checks, lints and runs the tests |

The renderer in `src/die/` is plain TypeScript with no dependencies. It reads no files and uses nothing of Bun's, so it draws the same dice in a browser. A die is a height map, lit once: its outline, pips and carvings are shapes measured by distance, and how it looks is plain data in `looks.ts`, with what each material is like to cut and to light beside it in `look.ts`.

Each die's surface texture is cut from an [ambientCG](https://ambientcg.com) photograph (CC0) in `assets/materials/`, the one folder of `assets/` that doesn't come from the game.

Code is [MIT](LICENSE) licensed. The dice art, icons, fonts and data in `assets/` are extracted from Kingdom Come: Deliverance II and belong to [Warhorse Studios](https://warhorsestudios.cz/en).
