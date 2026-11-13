# RoleTile

A square tile that names one of the three roles in its own colour: agents on Agentic Teal, robots on Robotic Orange, people on a light neutral. Use the set to explain who does what.

```html
<div class="uip-role uip-role--agents">
  <span class="uip-role__icon"><img src="agent-face.svg" alt=""></span>
  <span>Agents<br>think<span class="uip-stop">.</span></span>
</div>
```

**You provide:** the role modifier (`--agents`, `--robots`, `--people`), a two-line label, and the matching icon from the UiPath icon library inside `uip-role__icon` (agent face, robot face, human). No icons are bundled; an empty slot shows a dashed placeholder.

- Icons are white on the teal and orange tiles, black on the people tile.
- Label: Poppins Bold 24px, noun on the first line, verb on the second, square full stop.
- Show the tiles together and in this order: agents, robots, people.
- The white label on teal is 3.1:1; do not shrink it below 24px.

Do not swap the colours between roles, add a fourth role, or use the tiles as generic feature cards.
