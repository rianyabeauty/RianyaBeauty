---
inclusion: auto
---

# Hero Section — Do Not Touch

The homepage hero section must never be modified, regardless of what other changes are requested.

## What it covers

Everything inside the `<section class="bz-hero">` block in `public/site/index.html`, starting around line 5986:

```html
<section class="bz-hero">
  ...bz-hpetals, bz-hero-g, .tx, h1, .sub, .ctas, .art, .arch, .dot, .ring...
</section>
```

This includes:
- The `.bz-hero` CSS rules (lines ~2277–2299, ~3149–3153)
- The hero HTML template in the `vHomeB()` function
- The eyebrow text, h1, sub-heading, CTA buttons, arch image, dot image, ring element
- All hero animation keyframes and scroll parallax code referencing `.bz-hero`

## Rule

If a task involves changes anywhere on the page and the hero section would be affected — even indirectly — **skip the hero entirely**. Do not rewrite, refactor, restyle, or touch any part of it. Apply the requested change everywhere else and leave the hero as-is.
