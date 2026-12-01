<p align="center">
  <img src="media/title.png" alt="Luck Laid Bare">
  <br><br>
  <img src="media/flipbook.webp" alt="Every distinct die in the game, one after another">
</p>

Most dice in Kingdom Come: Deliverance II are weighted, and the game never tells you how. This mod puts each die's six faces in its item description, with the chance of rolling each one, taken straight from the game's own data.

Download it from [Nexus Mods](https://www.nexusmods.com/kingdomcomedeliverance2/mods/492).

<img src="media/presets.png" alt="Presets">

<img src="media/percentages_name.png" alt="Percentages"><br>
Each face's chance to the nearest percent. The likeliest faces glow, and faces that can't land are greyed out.<br>
<img src="media/percentages.png" alt="The Favourable die in the Percentages preset">

<img src="media/bars_name.png" alt="Bars"><br>
Each face's chance as a bar; the tick marks a fair die's 17%.<br>
<img src="media/bars.png" alt="The Favourable die in the Bars preset">

<img src="media/tallies_name.png" alt="Tallies"><br>
Chalk tally marks, one stroke for about every 6%.<br>
<img src="media/tallies.png" alt="The Favourable die in the Tallies preset">

<img src="media/sizes_name.png" alt="Sizes"><br>
No numbers. Less likely faces are drawn smaller.<br>
<img src="media/sizes.png" alt="The Favourable die in the Sizes preset">

<img src="media/sizes_glow_name.png" alt="Sizes Glow"><br>
Sizes, with the likeliest faces glowing.<br>
<img src="media/sizes_glow.png" alt="The Favourable die in the Sizes Glow preset">

<img src="media/installation.png" alt="Installation"><br>
Install one preset with Vortex, or extract it into `KingdomComeDeliverance2\Mods\` (create the Mods folder if it doesn't exist). Only one preset can be installed at a time.

<img src="media/uninstallation.png" alt="Uninstallation"><br>
Delete the `LuckLaidBare_` folder from `KingdomComeDeliverance2\Mods\`.

<img src="media/compatibility.png" alt="Compatibility"><br>
Works with anything that doesn't change dice descriptions. Built for game version 1.5.

<img src="media/source.png" alt="Source"><br>
Everything is built from the game files with [uv](https://docs.astral.sh/uv/) and [just](https://just.systems/):

| Recipe | Does |
| --- | --- |
| `just extract` | Reads the dice, icons, textures and fonts from the installed game (`KCD2` in `.env`) into `assets/` |
| `just build` | Renders every preset and packs one mod per preset into `dist/` |
| `just media` | Renders the images on this page and the Nexus gallery |
| `just check` | Lints with ruff |

Surface textures are from [ambientCG](https://ambientcg.com) (CC0).

Code is [MIT](LICENSE) licensed. The dice art, icons, fonts and data in `assets/` are extracted from Kingdom Come: Deliverance II and belong to [Warhorse Studios](https://warhorsestudios.cz/en).
