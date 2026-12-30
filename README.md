# NAME

demoengine - card choreography player for web pages

# SYNOPSIS

`<card-deck [src="script"] [controls] [autoplay] [loop] [assets="path"] [aria-label="text"]></card-deck>`

`<script src="cards.js"></script>`

# DESCRIPTION

Demoengine executes a card script on a canvas embedded in a web page. Stacks and notepads are drawn onto a logical stage (1280×720 by default, or the size passed to `canvas(width, height)`). The script defines the action sequence. With `controls`, the page exposes Play/Replay, Step, Reset, a step counter and a scrub slider. Intended use: demonstrating a card technique step by step, with a count recorded beside the cards.

The live site at <https://ramashvili.github.io/Demoengine/> is a demonstration of Demoengine and its lessons.

# USAGE

Copy `dist/` (`cards.js`, `assets/`, and any `lessons/` a page references) to the web site, then declare the element. A script can be loaded from `src` or written inline as a `<script type="text/carddeck">` child.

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

- `controls`: show the bar with Play/Replay, Step, the step counter (`0 / k` through `k / k`), the scrub slider and Reset. A script with no steps renders the canvas only. Absent, the element renders the canvas without controls.
- `autoplay`: begin playback as soon as the script and artwork load, starting with the initial hold. With `controls`, Play is shown pressed. Without `loop`, playback runs once and holds the final frame.
- `loop`: while playing, wrap to the initial hold after the last step and continue. Combine with `autoplay` for unattended loops, or end the script with `wait(ms)` for a pause between cycles.
- `src`: URL of the card script. Without `src`, the element reads its inline `<script type="text/carddeck">`.
- `assets`: root of the asset directory. The default is `assets/` next to `cards.js`.
- `aria-label`: accessible name passed to the canvas image. The default is `Card animation`.

All attributes are observed live and exposed as reflected properties where applicable (`controls`, `autoplay`, `loop`).

Playback counts positions 0 through k. Position 0 is the initial scene; position i is action i in flight or completed. Playback started from position 0 (Play, autoplay, Replay, each loop cycle) holds the initial scene for a fixed 1000 ms before action 1; the counter and slider remain at `0 / k` during the hold, then move to `1 / k` when action 1 starts. Step skips the hold and runs one action. At the end, Play reads Replay and restarts from the initial hold.

Site pages print each card script as a code block beside its demo, so browsers without script support still show the script text. Without canvas support the widget shows a labelled fallback code block containing the card script it would play. Errors are drawn on the canvas and reported on the element's `data-error` attribute.

Backs are resolved by name from `assets/backs/` (`back("classic-01")`). A card's back is bound when its deck is constructed and retained by face-down cards across transfers. If `back(...)` is omitted, `classic-01` is used. Only backs referenced by deployed scripts need to be shipped; a default build includes all 132 available backs.

# SCRIPT LANGUAGE

A script has one statement per line. `#` introduces a comment. A block is introduced by a line ending in `:`; subsequent indented lines belong to the block.

## Statements and built-ins

| Line | Meaning |
| --- | --- |
| `tempo(1000)` | set the step duration in milliseconds (default 1000) |
| `anim(0.8)` | set the animated fraction of each step, in [0, 1]; `animMs` is rounded to whole milliseconds, the remainder idles (default 0.8) |
| `wait(500)` | a step that only pauses, with intrinsic duration |
| `canvas(960, 600)` | set the logical stage size in whole pixels, 64..4096 each (default 1280×720); a setting, valid before the first action |
| `standard(52)` / `standard(54)` | standard deck as a top-first list: suits d, c, h, s, ranks A..K, then JOKER-B, JOKER-C; `52` omits jokers; `standard(54, face(UP))` is face up |
| `A = deck(standard(54))` | stack bound to `A`; unmarked cards are face down |
| `B = deck([])` | empty stack |
| `C = deck([10h, down(5d, 6h), up(2s, JOKER-B)])` | explicit top-first stack; `down(...)` and `up(...)` set facing for their operands |
| `A = deck(standard(54), at(240, 430), scale(0.8), back("classic-03"))` | stack options: centre of the bottom card, size multiplier, back name |
| `hand = deck([], at(360, 200))` | any identifier can name a stack |
| `pad = notepad(at(900, 300), scale(1.1), size(520, 260))` | allocate a notepad; `at` is the centre of the paper; defaults `(0, 0)`, scale 1, size 360×480; several pads are allowed; a pad renders only if declared |
| `i = 0` | bind a number, string or list |
| `while top(A) != 10h:` | repeat the indented block while the condition holds; `until` repeats while it does not |
| `if i > 3:` and `else:` | execute an indented block conditionally |
| `break` | leave the innermost `while` or `until` loop immediately |
| `tilt(20)` / `tilt(-10, 20)` | landing angle for moved cards: one finite number fixes it; two select a random angle per moved card on the circular arc from first to second, wrapping modulo 360; fractions are allowed; default −10 to 20 |
| `move(A, hand, 1)` | transfer the top card(s) of `A` to `hand`; `move(A, hand, all)` or `move(A, hand)` transfers the whole stack |
| `flipto(A, B, 3)` | transfer the top 3 cards of `A` to `B`, reversing the packet and toggling every facing in flight |
| `flip(hand)` | reverse the stack, toggle every facing in place and mirror each card's tilt (`+x` to `−x`) |
| `shuffle(A)` | reorder a stack at random and reset all tilts to 0; one animated step; order is fixed at compile time |
| `remove(A, pad)` | remove one or more stacks or notepads; one animated step flying them off the top right at 30 degrees over the animated share; later use is a compile error |
| `append(pad, "count = " + i)` | append a line to the notepad (a step) |
| `pad[1] = "x"`, `pad[1] += " more"` | replace a line or append text to it; extends with blank lines past the end (a step) |
| `pad[0]`, `len(pad)` | read a line (0-based, negative from the end) and count lines; out of range is `nil` |
| `values = []`, `append(values, i)` | append to a list (storage only, no step); read with `len(values)`, `values[0]`, `values[-1]`; assign with `values[1] = 7` |
| `text[0]`, `len(text)` | character indexing and character count |
| `split(text, sep)` | split a string at non-empty `sep` into a list of strings |
| `suit(card)` / `rank(card)` | suit string (`"d"`, `"c"`, `"h"`, `"s"`, or `nil` for jokers) and numeric rank (`A`=1, `2`..`10`, `J`=11, `Q`=12, `K`=13; both jokers are 14) |
| `matches(card, pattern)` | fnmatch-style full match over card text: `*` matches any sequence, `?` matches one character (`"*h"`, `"10*"`, `"JOKER-?"`) |
| `join(list, sep)` | join a list into one string with `sep` between elements |

Object creation (`deck(...)`, `notepad(...)`) may appear anywhere. Before the first action it is part of the initial scene and takes no step. After an action it is a step and the object flies in from the bottom right at 150 degrees over the animated share; `anim(0)` appears immediately. Every live stack or notepad must keep at least one variable pointing at it. Aliases may be reassigned freely, but reassigning its last name, including creating a new object under that name, is a compile error. A creation must be assigned to a name. Names become free again after `remove`. `canvas(...)` is valid only before the first action.

Card literals are `<rank><suit>`: rank `A`, `2`..`10`, `J`, `Q`, `K`, suit lowercase `d`, `c`, `h` or `s` (`As`, `10h`, `Kd`), or the jokers `JOKER-B` and `JOKER-C`. Every datum is a value; there is no attribute syntax. Stacks, notepads, numbers, strings, lists and cards are operated on by calls (`top(A)`, `len(A)`).

Expressions support `+ - * / % ** == != < <= > >=`, `and or not`, and parentheses. `**` is exponentiation, right-associative and tighter than unary minus. `%` follows Python: the result takes the divisor's sign. `True` and `False` are the boolean constants. Division or modulo by zero and non-finite results of `**` are compile errors. Expressions may nest at most 256 levels.

All cards start upright at 0 degrees. On each transfer, every moved card receives a landing angle drawn uniformly from [−10, 20] degrees unless `tilt()` overrides it; cards already on the destination keep their angle. `flipto` reverses the packet, toggles every card while translating, and assigns each card its landing angle as in `move`. `flip` mirrors existing tilts instead; `shuffle` resets every tilt to 0.

Notepad text uses a bundled Iosevka subset, so line wrapping is identical on every machine.

# EXAMPLES

Runnable examples live in `lessons/`:

- `lessons/lessons.md` is the numbered language reference, rendered as `lessons.html`.
- `lessons/count-depth.txt` and `lessons/decode.txt` are the complete example scripts rendered on the landing page `index.html` (the Examples page), each with its own heading, demo, description and code block; other `.txt` scripts in `lessons/` remain available to the lessons. The Playground page `playground.html` is a work-in-progress placeholder.
- Live site (demonstration and lessons for Demoengine): <https://ramashvili.github.io/Demoengine/> (Examples), <https://ramashvili.github.io/Demoengine/lessons.html> (Lessons), <https://ramashvili.github.io/Demoengine/playground.html> (Playground).

# LIMITS

- Playback is read-only; viewers cannot manipulate cards directly.
- No user-defined procedures; the built-ins are the complete vocabulary.
- At most 5000 steps per script, 100000 loop iterations in total, 100000 source characters, 4000 characters per string, 2000 elements per list, and 256 expression nesting levels. `append` or index write beyond a list's limit is an error; `split` yields at most 2000 parts and `join` at most 4000 characters.
- A compile error aborts the script and draws the diagnostic and line number on the canvas; the element also carries `data-error`.
- The stage defaults to 1280×720, can be set with `canvas(width, height)` from 64..4096 each, scales uniformly to the page width, and follows the stage aspect ratio. Narrow viewports scale the whole stage.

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

# SEE ALSO

`lessons/lessons.md` (language reference by example), `index.html` (the lesson scripts, landing page), <https://ramashvili.github.io/Demoengine/> (live site), `AGENTS.md` (maintainer notes).

# CREDITS

Card faces and backs are from [Vector Playing Cards 3.2](https://totalnonsense.com/open-source-vector-playing-cards/) by Chris Aguilar, copyright 2011, 2021 Chris Aguilar, conjurenation@gmail.com, under LGPL 3.0 (GPL 3.0 terms incorporated). Licence texts and authors are in `assets/licenses/`.

The bundled monospace subset is [Iosevka](https://typeof.net/Iosevka/) by Renzhi Li (Belleve Invis), under SIL OFL 1.1; see `assets/licenses/OFL-Iosevka.txt`.

# LICENSE

Demoengine's own code is released under the MIT License; see `LICENSE`. The bundled card artwork remains under its own LGPL 3.0 terms (GPL 3.0 terms incorporated), and the bundled font subset under SIL OFL 1.1. Those third-party terms apply to their respective files, not to Demoengine's code.
