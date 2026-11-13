# DataPoint

One number, one line of meaning, one bar. The report and social-tile treatment for a single statistic.

```html
<div class="uip-data">
  <span class="uip-data__value">60%</span>
  <span class="uip-data__label">prefer automated self-service.</span>
  <span class="uip-data__bar" aria-hidden="true"><i style="--value: 60%"></i></span>
</div>
```

**You provide:** the value as text, a short label that completes the sentence, and `--value` (a percentage) for the bar. Leave the bar out for numbers that are not a share of a whole.

- Value: Poppins Bold (`data-point`). Label: Inter Regular, lower case, ending in a full stop.
- The bar is `robotic-orange` on a `rule` track. `uip-data--agents` switches the bar to `agentic-teal` for agent-related figures. The number stays in `ink`.
- The number is always shown as text; the bar only supports it.
- Stack two or three with `space-6` between them, on `surface` or `surface-raised`.
- Use colour for the insight that matters. If every bar is orange, none stands out.
- Real, sourced figures only.

Do not round the bar ends, add gradients, or put more than one bar in a data point; a comparison is a chart.
