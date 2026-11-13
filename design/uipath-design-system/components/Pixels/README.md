# Pixels

Solid square units on one grid: the brand's graphic system. Use them to frame a message, anchor a photo or headshot, or build a composition that leads the eye.

```html
<div class="uip-ground--teal" style="position: relative">
  <div class="uip-pixels uip-pixels--br" style="--uip-cols: 5; --uip-px: 24px">
    <i style="--c: 2; --r: 1"></i>
    <i class="alt" style="--c: 5; --r: 1; --h: 2"></i>
    <i style="--c: 1; --r: 2"></i>
    <i class="alt" style="--c: 3; --r: 2; --w: 2"></i>
  </div>
</div>
```

**You provide:** the grid (`--uip-cols`, and `--uip-px` if not the `pixel-unit` token), one `<i>` per pixel with its column `--c` and row `--r` (and `--w`, `--h` to merge units), and the ground.

- Fill follows the ground automatically: `offset-grey` on white, `slate-4` on Deep Blue, `teal-1` on Bright Blue, `teal-4` on Agentic Teal, `orange-4` on Robotic Orange. `class="alt"` gives the secondary fill (`teal-3`, `orange-3`) on teal and orange grounds.
- `class="orange"`, `"teal"` or `"deep"` gives full-colour pixels for a composition on a white ground.
- `uip-pixels--tl`, `--tr`, `--bl`, `--br` pin a cluster to a corner of a positioned parent.
- One unit size per composition. Merged pixels are whole multiples of it.
- Make diagonal runs and stepped clusters that point at the message. Leave most of the grid empty.
- Keep text and the logo off the pixels unless the pixel is a large solid block.

Do not use white pixels, scatter pixels evenly, fill the grid like a Tetris board, mix unit sizes, or repeat solid pixels on a photo when the layout already has them (use `OutlinedPixels` there).
