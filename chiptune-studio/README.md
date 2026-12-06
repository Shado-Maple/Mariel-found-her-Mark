# shado-chip

An ASCII chiptune studio in the browser. Place notes on a grid, press play, send the tune to a friend as a link, or download it as a WAV.

No sign-up, no audio files, no backend: every sound is synthesised with the Web Audio API.

## Using it

- **Lead, harmony, bass** — tap a square to place a note, tap it again to remove it. With a mouse, drag to paint. Each track has its own waveform, volume, note length and octave, and can be muted or cleared.
- **Drums** — kick, snare, closed hat and open hat.
- **Edit bar A / B** — a tune is two bars of 16 steps. "Loop" decides which bars play.
- **Tempo & key** — bpm, swing, key and scale. Notes follow the scale, so a melody cannot go out of tune; changing the key moves the whole tune.
- **Song** — title, three demo tunes to start from, undo / redo, clear all, **share link**, **download .wav**.
- **Random** (lead) writes a new melody for the bar you are looking at.
- The `–` button on a track hides it.

Keyboard: `space` plays or stops, arrow keys and `enter` edit the focused grid, `delete` clears a square, `ctrl+z` / `ctrl+shift+z` undo and redo.

Your work is saved in the browser as you edit, and the colour theme is remembered.

## Sharing

"Share link" copies a URL that ends in `#s=…`. The whole tune is packed into that fragment, so:

- the link never expires and needs no database;
- the fragment is not sent to the server, so the tune stays private until you share the link;
- opening a link loads that tune. If you already had one of your own, undo brings it back.

## Files

| File | What it holds |
| --- | --- |
| `index.html`, `style.css` | the page and its terminal look |
| `song.js` | the song model, scales, the three demo tunes, random melodies and the share-link codec |
| `audio.js` | the sound engine: instruments, the step scheduler, WAV export |
| `app.js` | grids, controls, transport, sharing, saving |
| `fonts/` | JetBrains Mono (SIL Open Font License), so block characters look the same everywhere |
| `tests/` | unit tests, no dependencies |

`song.js` and `audio.js` load both as browser scripts and as Node modules, which is how the tests use them.

## Tests

    node --test tests/*.test.mjs

Needs Node 18 or newer. There is nothing to install.

## Deploying

It is a static site, so any static host works. `vercel.json` tells Vercel there is no build step.
