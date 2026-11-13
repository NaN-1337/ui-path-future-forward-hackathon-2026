# OutlinedPixels

Hairline square frames that hold or step around a few words. They add confident expression on photography and dark grounds while keeping the pixel structure.

```html
<div class="uip-ground--deep">
  <div class="uip-outlined" style="--uip-cols: 3; --uip-px: 96px">
    <div style="--c: 1; --r: 1"><span>Go</span></div>
    <div style="--c: 2; --r: 2; --w: 2; --h: 2"><span>boldly<span class="uip-stop">.</span></span></div>
  </div>
</div>
```

**You provide:** the grid (`--uip-cols`, `--uip-px`), one `<div>` per frame with `--c` and `--r` (and `--w`, `--h` for a larger square), the words wrapped in a `<span>` inside it, and the ground or photo behind.

- The outline always matches the text colour: white with white on dark grounds and photos, black or `ink` on light grounds. `uip-outlined--orange` sets both to `robotic-orange`.
- `uip-outlined--gradient` strokes the frames with the brand gradient (orange, white, teal); pair it with white or black text, whichever has contrast.
- A child with `class="text"` has no frame: use it for words that sit beside a frame rather than inside one.
- Frames meet corner to corner in a stepped run. Keep to two or three frames and one short phrase; the words stay dominant.
- Text is Poppins Bold with headline tracking.
- On photography, put the frames over a calm area and the white-out logo in a dark corner.

Do not fill the frames, mix outline colours, or use this in everyday documents; it is for high-impact formats such as large ads and key presentations.
