# Description

Demoengine is a card choreography player for web pages.

Demoengine interprets a card script and plays its action sequence on an HTML canvas embedded in a web page. Stacks and notepads are drawn upon a logical stage. The script specifies the actions. When the `controls` attribute is present, the element provides Play/Replay, Step, Reset, a step counter and a scrub slider. It is intended for demonstrating a card technique one action at a time.

The live site at <https://ramashvili.github.io/Demoengine/> is provided as a demonstration of Demoengine and its lessons.

# USAGE

`<card-deck [src="script"] [controls] [autoplay] [loop] [assets="path"] [aria-label="text"]></card-deck>`

`<script src="cards.js"></script>`

Place the files of `dist/` (`cards.js`, `assets/`, and any `lessons/` referenced by the page) on the web site, then declare the element. A script may be loaded from `src` or supplied inline as a `<script type="text/carddeck">` child. The logical stage is 1280×720 by default; `canvas(width, height)` sets it from 64..4096 pixels per side. The stage is scaled uniformly to the width of its container while preserving its aspect ratio; narrow viewports scale the entire stage.

```html
<card-deck src="lessons/count-10h.txt" controls></card-deck>
<script src="cards.js"></script>
```

```html
<card-deck controls>
  <script type="text/carddeck">
    A = deck(standard(54), at(210, 370))
    B = deck([], at(535, 460))
    pad = notepad(at(944, 252), size(420, 260), scale(1.4))
    flipto(A, B, 1)
    append(pad, "card flipped")
  </script>
</card-deck>
```

## Attributes

- `controls`: Show the controls bar: Play/Replay, Step, the step counter (from `0 / k` through `k / k`), the scrub slider and Reset. A script that compiles to zero steps shows the canvas alone. Without this attribute the element draws the canvas without controls.
- `autoplay`: Start playback after the script and artwork have loaded, beginning with the initial hold. When `controls` is present, Play appears pressed. Without `loop`, playback runs once and holds the final frame.
- `loop`: When playback reaches the end, wrap to the initial hold and continue. Combine with `autoplay` for unattended loops, or end the script with `wait(ms)` to pause between cycles.
- `src`: URL of the card script. If omitted, the element reads its inline `<script type="text/carddeck">` child.
- `assets`: Root of the asset directory; default `assets/` next to `cards.js`.
- `aria-label`: Accessible name for the canvas image; default `Card animation`.

All attributes are observed dynamically; where applicable they are reflected as JavaScript properties (`controls`, `autoplay`, `loop`).

Positions run from 0 through k. Position 0 denotes the initial scene; position i denotes action i in flight or completed. Playback begun from position 0 (Play, autoplay, Replay or a loop cycle) holds the initial scene for 1000 ms before action 1 starts; during the hold the counter and slider remain at `0 / k`, moving to `1 / k` when action 1 starts. Step bypasses the hold and executes one action. At the end of the script Play becomes Replay and restarts from the initial hold. Playback is read-only; viewers cannot manipulate cards directly.

The site pages print each card script as a code block beside its demonstration; browsers without script support therefore still display the script text. Where canvas support is absent the widget displays a labelled fallback code block containing the script it would play. A compile error aborts the script and draws the diagnostic and line number on the canvas; the element also sets the `data-error` attribute.

Card backs are resolved by name from `assets/backs/` (`back("classic-01")`). A card binds its back when its deck is constructed and retains that back when transferred face down to another stack. If `back(...)` is omitted, `classic-01` is assumed. Only backs referenced by deployed scripts need be shipped; a default build ships all 132 available backs.

# SCRIPT LANGUAGE

A script consists of one statement per line. `#` begins a comment. A block is introduced by a line ending in `:`; the following indented lines constitute the block.

## Statements and built-ins

| Line | Meaning |
| --- | --- |
| `tempo(1000)` | Set the step duration in milliseconds (default 1000). |
| `anim(0.8)` | Set the animated share of each step, in [0, 1]; the flight time `animMs` is rounded to whole milliseconds and the remainder is idle (default 0.8). |
| `wait(500)` | Advance one step that only pauses, for its intrinsic duration. |
| `canvas(960, 600)` | Set the logical stage size in whole pixels, 64..4096 each side (default 1280×720); a setting, valid only before the first action. |
| `standard(52)` / `standard(54)` | Yield the standard deck as a top-first list: suits d, c, h, s, ranks A..K, then JOKER-B and JOKER-C; `52` omits the jokers; `standard(54, face(UP))` yields it face up. |
| `A = deck(standard(54))` | Bind a stack to `A`; unmarked cards are face down. |
| `B = deck([])` | An empty stack. |
| `C = deck([10h, down(5d, 6h), up(2s, JOKER-B)])` | An explicit top-first stack; `down(...)` and `up(...)` set the facing of their operands. |
| `A = deck(standard(54), at(240, 430), scale(0.8), back("classic-03"))` | Stack options: centre of the bottom card, size multiplier and back name. |
| `hand = deck([], at(360, 200))` | Any identifier may name a stack. |
| `pad = notepad(at(900, 300), scale(1.1), size(520, 260))` | Allocate a notepad; `at` is the centre of the paper; defaults are `(0, 0)`, scale 1, size 360×480; multiple pads are permitted; a pad is drawn only if declared. |
| `i = 0` | Bind a number, string or list. |
| `while top(A) != 10h:` | Repeat the indented block while the condition holds; `until` repeats while it does not. |
| `if i > 3:` and `else:` | Execute an indented block conditionally. |
| `break` | Leave the innermost `while` or `until` loop immediately. |
| `tilt(20)` / `tilt(-10, 20)` | Set the landing angle for moved cards: one finite number fixes it; two draw a random angle per moved card along the circular arc from first to second, wrapping modulo 360; fractions are permitted; default −10 to 20. |
| `move(A, hand, 1)` | Transfer the top card(s) of `A` to `hand`; `move(A, hand, all)` or `move(A, hand)` transfers the entire stack. |
| `flipto(A, B, 3)` | Transfer the top 3 cards of `A` to `B`, reversing the packet and toggling every facing in flight. |
| `flip(hand)` | Reverse the stack, toggle every facing in place and mirror each card's tilt (`+x` to `−x`). |
| `shuffle(A)` | Reorder a stack at random and reset all tilts to 0; one animated step; the order is fixed at compile time. |
| `remove(A, pad)` | Remove one or more stacks or notepads; one animated step, flying off the upper right at 30 degrees over the animated share; later use is a compile error. |
| `append(pad, "count = " + i)` | Append a line to the notepad (one step). |
| `pad[1] = "x"`, `pad[1] += " more"` | Replace a line or append text to it; blank lines extend the pad as needed (one step). |
| `pad[0]`, `len(pad)` | Read a line (0-based, negative indices count from the end) or count lines; an out-of-range read yields `nil`. |
| `values = []`, `append(values, i)` | Append to a list (storage only, no step); read with `len(values)`, `values[0]`, `values[-1]`; assign with `values[1] = 7`. |
| `text[0]`, `len(text)` | Index characters and measure string length. |
| `split(text, sep)` | Split a string at a non-empty `sep` into a list of strings. |
| `suit(card)` / `rank(card)` | Return the suit string (`"d"`, `"c"`, `"h"`, `"s"`, or `nil` for jokers) and numeric rank (`A`=1, `2`..`10`, `J`=11, `Q`=12, `K`=13; both jokers are 14). |
| `matches(card, pattern)` | Perform an fnmatch-style full match over card text: `*` matches any sequence, `?` matches one character (`"*h"`, `"10*"`, `"JOKER-?"`). |
| `join(list, sep)` | Join a list into one string, separating elements with `sep`. |

Object creation (`deck(...)`, `notepad(...)`) is permitted anywhere. If it precedes the first action it belongs to the initial scene and consumes no step. If it follows an action it constitutes a step, and the object flies in from the lower right at 150 degrees over the animated share; `anim(0)` instantiates it immediately. Every live stack or notepad must retain at least one variable referring to it. Aliases may be reassigned freely; reassigning the last name, including creating a new object under that name, is a compile error. A creation must be assigned to a name. Names become free after `remove`. `canvas(...)` is valid only before the first action.

Card literals take the form `<rank><suit>`: rank `A`, `2`..`10`, `J`, `Q`, `K`; suit lowercase `d`, `c`, `h` or `s` (`As`, `10h`, `Kd`); or the jokers `JOKER-B` and `JOKER-C`. All data are values; no attribute syntax exists. Stacks, notepads, numbers, strings, lists and cards are operated upon by calls (`top(A)`, `len(A)`).

Expressions admit `+ - * / % ** == != < <= > >=`, `and`, `or`, `not`, and parentheses. `**` denotes exponentiation, right-associative and binding tighter than unary minus. `%` follows Python conventions: the result takes the divisor's sign. `True` and `False` are the boolean constants. Division or remainder by zero and non-finite results of `**` are compile errors. Expressions may nest to at most 256 levels.

All cards begin upright at 0 degrees. On each transfer every moved card receives a landing angle drawn uniformly from [−10, 20] degrees unless `tilt()` overrides it; cards already on the destination retain their angle. `flipto` reverses the packet, toggles every card while translating, and assigns each card its landing angle as in `move`. `flip` mirrors existing tilts; `shuffle` resets every tilt to 0.

Notepad text is rendered in a bundled Iosevka subset, so line wrapping is identical on every machine.

# EXAMPLES

Runnable examples are provided under `lessons/`:

- `lessons/lessons.md`: the numbered language reference, rendered as `lessons.html`.
- `lessons/count-depth.txt` and `lessons/decode.txt`: the complete example scripts rendered on the landing page `index.html` (the Examples page), each with its own heading, demonstration, description and code block; other `.txt` scripts in `lessons/` remain available to the lessons. The Playground page `playground.html` is a work-in-progress placeholder.
- Live site (demonstration and lessons for Demoengine): <https://ramashvili.github.io/Demoengine/> (Examples), <https://ramashvili.github.io/Demoengine/lessons.html> (Lessons), <https://ramashvili.github.io/Demoengine/playground.html> (Playground).

# LIMITS

- User-defined functions and `for` loops are not supported. The built-in calls constitute the complete vocabulary.
- At most 5000 steps per script, 100000 loop iterations in total, 100000 source characters, 4000 characters per string, 2000 elements per list, and 256 expression nesting levels. Appending or writing a list beyond its limit is an error; `split` produces at most 2000 parts and `join` at most 4000 characters.

# FILES

- `dist/cards.js`: script-tag bundle registering `<card-deck>`.
- `dist/cards.esm.js`: module bundle exposing the same API.
- `dist/assets/faces.pack`: all 54 face SVGs in one static pack.
- `dist/assets/backs/`: selected back SVGs; a default build ships all 132.
- `dist/assets/fonts/demoengine-mono.woff2`: bundled monospace subset.
- `dist/LICENSE`: MIT licence for Demoengine's own code.
- `dist/assets/licenses/`: third-party licence and author texts.
- `lessons/`: runnable scripts and the lessons document.
- `assets/`: original Vector Cards face SVGs and original back sheets plus manifest; the build cuts the cards for `dist/` on each build.
- `README.md`: this document.
- `AGENTS.md`: maintainer notes.
- `package.json`: build scripts and package metadata.

# CREDITS

Card faces and backs originate from [Vector Playing Cards 3.2](https://totalnonsense.com/open-source-vector-playing-cards/) by Chris Aguilar, copyright 2011, 2021 Chris Aguilar, <conjurenation@gmail.com>, distributed under LGPL 3.0 (GPL 3.0 terms incorporated). Licence texts and authors are provided in `assets/licenses/`.

The bundled monospace subset is [Iosevka](https://typeof.net/Iosevka/) by Renzhi Li (Belleve Invis), distributed under SIL OFL 1.1; see `assets/licenses/OFL-Iosevka.txt`.

# LICENSE

Demoengine's own code is released under the MIT License; see `LICENSE`. The bundled card artwork remains under its own LGPL 3.0 terms (GPL 3.0 terms incorporated), and the bundled font subset under SIL OFL 1.1. Those third-party terms apply to their respective files, not to Demoengine's code.
