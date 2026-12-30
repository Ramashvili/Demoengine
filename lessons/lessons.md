# Card scripts by example

`demoengine` script language, by example. A script is a sequence of statements addressed to a card table: one statement per line, with blank lines and `#` comments ignored.

Card literal syntax: `<rank><suit>`, where `<rank>` is one of `A`, `2`..`10`, `J`, `Q`, `K` and `<suit>` is a lowercase `d`, `c`, `h` or `s` (`As`, `10h`, `Kd`); joker literals are `JOKER-B` and `JOKER-C`. An uppercase suit (for example `10H`) is an error.

## 1. A stack on the table

```
A = deck([10h, 5d, JOKER-B])
```

`A = deck([...])` allocates a stack and binds it to `A`. The list is ordered top-first: `10h` is the top card, `JOKER-B` the bottom card. Cards are initially face-down. The pile is anchored on its bottom card. Names start with a letter or underscore and continue with letters, digits and underscores; keywords, constants and built-in call names are reserved and cannot be used as names.

## 2. Placing and sizing a stack

```
canvas(960, 600)
A = deck([10h, 5d, JOKER-C], at(640, 360))
B = deck([10h, JOKER-B], at(240, 430), scale(0.8), back("classic-07"))
```

`canvas(width, height)` sets the logical stage size in whole pixels (default 1280 by 720; each side 64 to 4096). It is a setting and must come before the first action; coordinates and sizes stay in stage units, and the element scales the stage uniformly to its container width with the canvas aspect ratio matching the stage.

Option arguments are calls evaluated inside the call that accepts them. `at(x, y)` sets the centre of the bottom card of the pile; coordinates may be fractional, and without `at` stacks are laid out from (240, 430), 240 apart. `scale(s)` multiplies the drawn size (a number greater than 0, fractions allowed). `back("name")` selects the card back from `assets/backs/`; without it, `classic-01` is used. A card keeps the back of the stack it was declared in when it moves to another stack.

## 3. A standard deck

```
A = deck(standard(54), at(420, 430))
```

`standard(54)` yields the 54-card deck: suits in order d, c, h, s, ranks ascending A through K, followed by `JOKER-B` and `JOKER-C`. `standard(52)` omits the jokers.

## 4. Facing one card at a time

```
A = deck([10h, down(5d, 6h), up(2s, JOKER-B)], at(640, 360))
```

Cards not wrapped in a facing call are face-down. `up(...)` and `down(...)` accept one or more card literals and set their facing to face-up or face-down respectively.

## 5. A face-up standard deck

```
A = deck(standard(54, face(UP)), at(420, 430))
```

`face(UP)` turns the standard deck over: card order is reversed and all cards are marked face-up, placing `JOKER-C` on top. `face(DOWN)` requests the default face-down deck. `UP` and `DOWN` are meaningful only as operands to `face(...)`.

## 6. A notepad

```
pad = notepad(at(1080, 320))
append(pad, "hello")
```

`pad = notepad(...)` allocates a notepad and binds it to `pad`. `at(x, y)` is the centre of the paper, whatever its size and scale; defaults are position (0, 0) and scale 1. `append(pad, "hello")` appends one line to the pad. Quoted text is a string literal. No pad is rendered unless declared. Notepad text is drawn in a bundled Iosevka subset, so wrapping and line fit are the same on every machine.

## 7. A sized notepad

```
pad = notepad(at(340, 330), size(520, 260))
append(pad, "wide pad")
```

`size(w, h)` sets the width and height of the paper in stage units at scale 1 (fractions allowed; both greater than 0); defaults are 360 by 480. `scale(s)` multiplies the whole notepad uniformly, including its text and line spacing; `size` changes only the paper box, so a wider pad wraps text at a wider column and a shorter pad shows fewer ruled rows.

## 8. Reading the table: len and top

```
A = deck([10h, JOKER-C, 3c], at(420, 430))
pad = notepad(at(1080, 320))
append(pad, len(A))
append(pad, top(A))
```

`len(A)` evaluates to the number of cards in a stack; `top(A)` evaluates to its top card.

## 9. Table, hand and pile

```
A = deck([10h, 5d, JOKER-B], at(240, 430))
B = deck([], at(480, 430))
hand = deck([], at(360, 200))
pad = notepad(at(1080, 320))

move(A, hand, all)
flip(hand)
move(hand, B)
append(pad, "packet flipped")
```

`hand` is an ordinary stack bound to that name. `move(A, hand, all)` transfers the top `all` cards of A to the hand; `flip(hand)` reverses the stack and toggles the facing of every card; `move(hand, B)` transfers the packet to B.

## 10. One card at a time

```
A = deck([10h, JOKER-C, 3c], at(240, 430))
B = deck([], at(520, 430))
move(A, B, 1)
move(A, B, 1)
```

The third operand of `move` specifies the card count: `1` selects the top card only. The count must be a positive whole number; if omitted, it defaults to `all`.

## 11. Shuffling a stack

```
A = deck(standard(54), at(420, 430))
shuffle(A)
```

`shuffle(A)` reorders the cards of a stack at random. It is an action and one step, animated; cards keep their facing and back, every card's tilt resets to 0, and the stack keeps its position and size. The random order is fixed when the script is compiled, so replay and seeking show the same shuffle. Compilation happens on page load; refreshing the page compiles the script again and yields a different shuffle.

## 12. Cards land a little tilted

```
A = deck(standard(54), at(240, 430))
B = deck([], at(520, 430))
tilt(0)
move(A, B, 3)
tilt(12)
move(A, B, 1)
tilt(45, -175)
move(A, B, 2)
```

`tilt(deg)` sets a fixed landing angle in degrees, with 0 upright; `tilt(lo, hi)` selects a fresh angle for each moved card. Angles are absolute landing angles (they do not accumulate) and may be fractional. The default setting is `tilt(-10, 20)`. `tilt` may be called anywhere and applies to every move and `flipto` compiled after it.

Angles are interpreted modulo 360: a two-operand range traverses the circle from `lo` to `hi` in the increasing direction, wrapping at 360; the starting angle is included and the ending angle excluded (unless the endpoints are equal). `tilt(45, -175)` denotes the 140-degree arc 45..185 (equivalent to -175); operands are not swapped, so `tilt(20, -10)` traverses the long arc 20..350. Equal endpoints fix the angle (`tilt(45, 45)` is 45); a full turn (`tilt(0, 360)`) spans the whole circle. Every card of the transferred packet receives a landing angle from the setting (each its own draw for a range); cards already on the destination stack retain their tilt. `flip` takes no fresh angle: it reverses the stack, turns every card over and mirrors each card's tilt (`+x` becomes `-x` and back; `0` stays `0`).

## 13. Flipping while moving

```
A = deck([10h, JOKER-B, 3c], at(240, 430))
B = deck([], at(520, 430))
flipto(A, B, 2)
```

`flipto` accepts the same operands as `move` and transfers the selected packet while turning it over in flight: card order is reversed and the facing of every card is toggled. `flipto(A, B)` turns the entire stack onto B. Every card of the turned packet receives a landing angle as with `move`; cards already on the destination stack retain their tilt.

## 14. Timing

```
A = deck([10h, JOKER-C, 3c], at(240, 430))
B = deck([], at(520, 430))
tempo(1200)
anim(0.5)
move(A, B, 1)
tempo(400)
anim(0.25)
move(A, B, 1)
anim(0)
move(A, B, 1)
```

`tempo(ms)` sets step duration in milliseconds as a non-negative number (fractions are allowed); `anim(share)` sets the fraction of that duration spent animating, in `[0, 1]`; the remainder of the step is idle. Defaults are `tempo(1000)` and `anim(0.8)` (an 800 ms flight). The flight time is rounded to the nearest whole millisecond. `anim(0)` commits the step result immediately; `anim(1)` occupies the whole step with motion. Only `move`, `flipto`, `flip`, `shuffle` and `remove` animate, and stacks or notepads created after the first action fly in; a notepad write commits at once. Both settings may be called mid-script and affect subsequent steps; changing `tempo` rescales the flight time of the share already in effect.

## 15. Waiting

```
A = deck([10h, JOKER-B, 3c], at(240, 430))
B = deck([], at(520, 430))
move(A, B, 1)
wait(800)
move(A, B, 1)
```

`wait(ms)` is a step that pauses for the specified number of milliseconds (a non-negative number; fractions are allowed). Its duration is intrinsic: a `wait(800)` step lasts 800 ms and performs no motion regardless of `tempo` or `anim`.

## 16. Numbers and text

```
pad = notepad(at(1080, 320))
n = 2 + 3 - 1
append(pad, "n is " + n)
append(pad, n < 10)
append(pad, True)
append(pad, 10h)
append(pad, 2 ** 10)
append(pad, -7 % 3)
```

Numeric operators: `+`, `-`, `*`, `/`, `%` (modulo) and `**` (exponentiation); `**` binds tightest and is right-associative (`2 ** 3 ** 2` is `2 ** 9`, `-2 ** 2` is `-4`), then `*`, `/` and `%`, then `+` and `-`. Exponents may be negative or fractional (`2 ** -1` is `0.5`); a result that is not a finite number is an error at compile time, and zero raised to a negative power is an error. Modulo follows Python: the result has the sign of the divisor (`-7 % 3` is `2`, `7 % -3` is `-2`). Division or modulo by zero is an error at compile time. Comparisons: `==`, `!=`, `<`, `<=`, `>`, `>=`. `True` and `False` are the boolean constants. String concatenation with `+` coerces numbers, booleans and cards to text; `nil`, lists, stacks and notepads have no text form. String escapes: `\n`, `\t`, `\r`, `\\`, `\"`.

## 17. Expressions as arguments

```
TEMPO = 800
tempo(TEMPO)
anim(1 / 4)
A = deck([10h, JOKER-C], at(420, 430))
B = deck([], at(520, 430))
move(A, B, 1)
```

Expressions are accepted wherever a value is expected, including arguments.

## 18. Changing a value

```
pad = notepad(at(1080, 320))
i = 5
i += 3
i -= 1
append(pad, i)
```

`=` performs assignment; `==` performs comparison. `+=` adds to a binding and `-=` subtracts from it; on a string, `+=` concatenates.

## 19. A list of values

```
pad = notepad(at(1080, 320))
values = []
append(values, 3)
append(values, 7)
append(pad, len(values))
append(pad, values[0] + values[-1])
```

`values = []` constructs an empty list. `append(values, 3)` stores a value; it is storage only and is not a step. `len(values)` yields the number of elements; `values[0]` is the first element and `values[-1]` the last.

## 20. Reading nothing: nil

```
A = deck([])
pad = notepad(at(1080, 320))
values = []
append(pad, top(A))
append(pad, top(A) == nil)
append(pad, values[0] == nil)
```

`top` of an empty stack and an out-of-range read evaluate to `nil`. `nil` equals only `nil`, so `top(A) == nil` tests stack emptiness; comparing `nil` with any other value yields `False` rather than an error. Use of `nil` where a card, number, string, list, stack or notepad is required is an error (`len(nil)` reports `len() needs a stack, a list, a string or a notepad, got nil`).

## 21. Writing into a list

```
pad = notepad(at(1080, 320))
values = [1, 2]
values[0] = 7
values[3] = 9
values[1] += 5
append(pad, values[0] + " " + values[1] + " " + values[3])
```

`values[i] = value` assigns at index `i`; `values[i] += value` adds to the element at `i`. Assignment beyond the end extends the list with `nil` elements, so after `values[3] = 9` index 2 holds `nil`. Negative indices count from the end (`values[-1] = 0` assigns the last element).

## 22. Strings index and measure

```
pad = notepad(at(1080, 320))
word = "cards"
append(pad, len(word))
append(pad, word[0])
append(pad, word[-1])
append(pad, word[5] == nil)
```

String indexing matches list indexing: `len(word)` yields the character count; `word[0]` is the first character; `word[-1]` the last; an out-of-range read yields `nil`. Strings are immutable: `word[0] = "b"` is an error.

## 23. split and join

```
pad = notepad(at(1080, 320))
word = "one two three"
words = split(word, " ")
append(pad, words[0] + "+" + words[-1])
append(pad, join(words, "-"))
```

`split(text, sep)` splits a string at the non-empty separator `sep` and returns a list of strings; splitting `""` returns a one-element list containing an empty string. `join(list, sep)` joins a list into one string using `sep`; elements may be numbers, `True`/`False`, cards or strings (as with `+`), while `nil`, lists, stacks and notepads are rejected. Both produce no step.

## 24. Suits, ranks and wildcard matching

```
A = deck([10h, JOKER-B, 3c], at(240, 430))
pad = notepad(at(1080, 320))
append(pad, suit(top(A)))
append(pad, rank(top(A)))
append(pad, rank(top(A)) > 10)
append(pad, matches(top(A), "1?h"))
append(pad, suit(JOKER-B))
append(pad, rank(JOKER-B))
append(pad, matches(JOKER-B, "JOKER-?"))
```

`suit(card)` returns the suit as `"d"`, `"c"`, `"h"` or `"s"`, and `nil` for a joker. `rank(card)` returns a number so ranks compare with `<`, `<=`, `==`, `>=` and `>`: `A` is 1, `2` to `10` are their face values, `J` is 11, `Q` is 12, `K` is 13, and both jokers are 14. `matches(card, pattern)` tests whether the canonical card text (`10h`, `Ad`, `JOKER-B`) matches a string pattern in full: `*` matches any sequence and `?` matches one character, so `*h` is hearts, `10*` is tens, `?h` is a single-character-rank heart, and `JOKER-?` is either joker.

## 25. Editing notepad lines

```
pad = notepad(at(1080, 320))
append(pad, "first")
append(pad, "second")
pad[0] = "changed"
pad[1] += "!"
pad[2] = ""
pad[4] = "late"
append(pad, pad[4])
append(pad, len(pad))
```

A pad's lines are read like a file: `len(pad)` yields the line count; `pad[i]` yields line `i` (0-based; negative indices count from the end); an out-of-range read yields `nil`.

Writing a pad is an action and consumes one step. `append(pad, value)` appends a line at the end. `pad[i] = value` replaces line `i`, extending the pad with blank lines if `i` is beyond the end. `pad[i] += value` appends text to line `i` and extends likewise. `pad[i] = ""` clears the line to a blank row. Values are rendered as text: numbers, `True`/`False`, cards, strings and `nil`.

## 26. Several notepads

```
left = notepad(at(260, 320))
right = notepad(at(744, 272), scale(0.8))
append(left, "left pad")
append(right, "right pad")
```

Each `notepad(...)` call creates an independent notepad value with its own `at` and `scale`.

## 27. Loops

```
A = deck(standard(54), at(240, 430))
B = deck([], at(520, 430))
pad = notepad(at(1080, 320))
i = 0
while i < 3:
    flipto(A, B, 1)
    append(pad, top(B))
    i += 1
```

`#` begins a comment. A line ending in `:` opens an indented block. The block repeats while the `while` condition evaluates to `True`; the condition must evaluate to a boolean.

```
pad = notepad(at(1080, 320))
i = 0
until i == 3:
    append(pad, "until " + i)
    i += 1
```

`until cond:` is equivalent to `while not cond:`: iteration continues while the condition is false. Actions and the `tempo`, `anim` and `tilt` settings are permitted inside a loop body.

## 28. Branches

```
A = deck([10h, JOKER-B, 3c], at(640, 360))
pad = notepad(at(1080, 320))
if top(A) == 10h and len(A) == 3:
    append(pad, "ready")
else:
    append(pad, "check the deck")
```

`if cond:` executes its indented block when the condition is `True`; the condition must evaluate to a boolean, as in a loop. The optional `else:` block executes otherwise. `and`, `or` and `not` combine conditions. There is no `elif`; nest an `if` inside the `else:` block instead.

## 29. Breaking out of a loop

```
pad = notepad(at(1080, 320))
i = 0
while i < 10:
    if i == 2:
        break
    append(pad, "i is " + i)
    i += 1
```

`break` terminates the innermost `while` or `until` loop immediately; execution resumes at the statement following the loop. `break` outside a loop is a compile error.

## 30. Creating objects later

```
tempo(1200)
A = deck([10h, JOKER-C, 3c], at(240, 430))
flip(A)
B = deck([], at(520, 430))
move(A, B, 1)
pad = notepad(at(1080, 320))
append(pad, "after the move")
```

`deck(...)` and `notepad(...)` may be called anywhere, including inside loops and `if` blocks. Before the first action they are part of the initial scene and take no step; after an action each creation is a step of its own, and the new object flies in from the bottom right at 150 degrees during `animMs` (`anim(0)` appears at once). A new object receives the next declaration order and the next default stack position. A creation must be assigned to a variable name.

Every live stack or notepad must keep at least one variable pointing at it: `B = A` is a valid alias, and a variable may be reassigned when another variable still points at its old object; reassigning the last name (including creating a new object under that name) is a compile error. Once `remove(A)` deletes the object, its name is free again. `canvas(...)` alone remains a setting that must come before the first action.

## 31. Removing an object

```
canvas(900, 600)
tempo(1200)
A = deck(standard(54, face(UP)), at(240, 430))
B = deck([], at(500, 430))
pad = notepad(at(730, 160), size(220, 160))
flipto(A, B, 2)
remove(A, pad)
```

`remove(values...)` removes one or more stacks and notepads from the stage in one step: the objects fly off the screen to the top right at 30 degrees during `animMs`; with `anim(0)` they disappear at once. Earlier frames and replays still show them, later frames leave them out, and using any removed value afterwards is a compile error.

## 32. Worked example: how deep is a random card

```
# Count how deep a chosen card is in the deck: the question sits on the first
# notepad line, the count on the second, rewritten after every card (never
# appended). Set target to any card literal below.
tempo(280)
anim(1)

pad = notepad(size(420, 260), at(944, 252), scale(1.4))
A = deck(standard(54), at(210, 370), back("chimera-57"))
B = deck([], at(535, 460))

tempo(1200)
shuffle(A)

target = Jc
pad[0] = "How deep is " + target + " card?"
pad[1] = "We expect value between 0 and 53."
pad[3] = "depth: "

tempo(130)
i = 0
until top(B) == target:
    flipto(A, B, 1)
    pad[3] = "depth: " + i
    i += 1
```

A complete script built from the parts above: it shuffles the deck, asks the question on the first notepad line, deals cards face up from A onto B until `Jc` lands on top, and rewrites its 0-based depth in the counter line after each card.

## Every call

| Call | What it does |
| --- | --- |
| `deck(cards, at(x, y), scale(s), back("name"))` | a stack from a list of cards; the first card is on top; `back` defaults to `classic-01` |
| `standard(52)` / `standard(54)` | the standard deck as a list of cards; `face(UP)` turns it over |
| `face(UP)` / `face(DOWN)` | the facing taken inside `standard(...)`; `UP` and `DOWN` are the two facings it accepts |
| `up(cards…)` / `down(cards…)` | mark cards face-up or face-down inside a deck list |
| `canvas(width, height)` | set the logical stage size in whole pixels, 64 to 4096 each (default 1280 by 720); a setting, before the first action |
| `notepad(at(x, y), scale(s), size(w, h))` | a notepad value holding text lines; `at` is the centre of the paper; default at (0, 0), scale 1, size 360 x 480 at scale 1; before the first action part of the initial scene, later a creation step; a pad is drawn only when declared |
| `tempo(ms)` / `anim(share)` | the length of a step in milliseconds (any non-negative number, fractions allowed) and the share of it (0 to 1) spent animating; the flight is rounded to whole milliseconds; applies to every step after the call, so both may be changed mid-script |
| `tilt(deg)` / `tilt(lo, hi)` | the angle each moved card lands at: one finite number fixes it, two pick a fresh number per card on the arc from `lo` to `hi`, wrapping round 360 (default -10 to 20); applies to moves and `flipto` after the call |
| `wait(ms)` | a step that only pauses for `ms` milliseconds (non-negative, fractions allowed), with its own duration |
| `move(from, to, n)` | move the top n cards onto another stack; `n` is a positive whole number and defaults to `all` |
| `flipto(from, to, n)` | move the top n cards onto another stack and turn the packet over on the way: reversed and every card turned over; `n` defaults to `all` |
| `flip(stack)` | reverse the stack, turn every card over and mirror each card's tilt (`+x` to `-x`) |
| `shuffle(stack)` | reorder the cards of a stack at random and reset all tilts to 0 (one animated step; order fixed at compile time) |
| `remove(values...)` | remove one or more stacks or notepads from the stage (one step; they fly off the top right at 30 degrees over `animMs`; later use is a compile error) |
| `break` | inside a loop body, leave the innermost loop at once; an error outside a loop |
| `top(stack)` | the top card, for a comparison; `nil` when the stack is empty |
| `len(value)` | how many cards, values, characters or lines a stack, a list, a string or a notepad holds |
| `suit(card)` | a card's suit as `"d"`, `"c"`, `"h"` or `"s"`; `nil` for a joker |
| `rank(card)` | a card's numeric rank: `A`=1, `2`..`10`, `J`=11, `Q`=12, `K`=13, both jokers 14 |
| `matches(card, pattern)` | match a card's whole text against a string pattern: `*` any sequence, `?` one character (`"*h"`, `"10*"`, `"JOKER-?"`) |
| `append(list, value)` | add a value to a list; storage only, not a step |
| `append(pad, value)` | write a value as a new line at the bottom of a notepad (a step) |
| `pad[i] = value`, `pad[i] += value` | rewrite line `i` or add text to it, growing with blank lines past the end (a step) |
| `values[i] = value`, `values[i] += value` | write a value at index `i` of a list, growing it with `nil`s past the end |
| `values[0]`, `values[-1]`, `text[0]`, `pad[0]` | read a value from a list, a character from a string or a line from a notepad; `nil` past the end |
| `split(text, sep)` | cut a string into a list of strings at `sep`; `sep` must not be empty |
| `join(list, sep)` | join a list into one string with `sep` between values; numbers, `True`/`False` and cards join like with `+` |
| `True`, `False`, `nil`, `all` | the constants; `nil` is what reading nothing gives; `all` is the move count for the whole stack |

`=` performs assignment; `==` performs comparison. `+=` and `-=` add to or subtract from a variable or an indexed location; `+=` concatenates strings.

## Limits

There are no user-defined procedures; the calls listed under Every call are the whole vocabulary. Compilation validates the entire script before playback. Source length: at most 100000 characters. Expressions may nest at most 256 levels (parentheses, lists, calls, power chains); deeper nesting is a compile error rather than a stack overflow. String values: at most 4000 characters (a notepad line exceeding this is truncated with an ellipsis). Lists: at most 2000 elements (appending or assigning an index past that is an error). Loop iterations: at most 100000 in total. Steps: at most 5000. A number literal too large to represent is an error. `scale` requires a finite number greater than 0; `size` requires finite numbers greater than 0; `at` requires finite numbers; indices must be whole numbers; `tilt` requires finite degrees; `tempo` and `wait` require non-negative numbers of milliseconds; `anim` requires a number in [0, 1]; `canvas` takes two whole numbers from 64 to 4096. `split` produces at most 2000 parts; `join` produces at most 4000 characters.