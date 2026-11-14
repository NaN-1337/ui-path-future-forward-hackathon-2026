# A/B test example on slide 2C

Slide 2 draws two checkout pages in HTML; it uses no screenshots and none of the shop's design.

- **The case (real).** Doctor FootCare redesigned its checkout page and lost 90% of its revenue. Most of the changes were positive; the critical one was a new discount-code field, which made people wonder whether they were paying too much. Removing the field raised conversion 6.5% relative to the old page.
  - Source: Kohavi, Longbotham, Sommerfield, Henne, "Controlled experiments on the web: survey and practical guide" (Microsoft, KDD 2007), sections 2.1 and 2.3: https://cdn.elezea.com/pdf/GuideControlledExperiments.pdf . The paper takes the case from Bryan Eisenberg's articles.
  - Caveat if asked: the two real pages differed in nine ways; the authors name the coupon field as the cause.
- **The drawing (ours).** The product, prices in RON and field labels are illustrative. A has the "Cod de reducere" field, lit in purple; B is the same page without it.

Earlier versions (Muc-Off, Poteca screenshots, a Bing search ad) were dropped because they were hard to read or not a shop page. `mucoff-*.jpg` stay because `slides/options.html` uses them.
