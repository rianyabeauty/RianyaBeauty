'use strict';
/* =====================================================================
   RIANYA website content: every text, photo and list the admin can edit.
   Defaults follow the "Website Content & Developer Implementation Brief".
   The website reads these defaults from /content.js and overrides them
   with whatever the admin saved (GET /api/content).
   Field types: text, area, img, imgs, lines, rows, bool, url
   ===================================================================== */
const I = 'assets/img/';
const IMG = {
  cleanser: ['e50a182b08', '37243799e3', 'fda153be2c', 'f521e3da61', '06c5bcf634'].map(x => I + x + '.jpg'),
  serum: ['fe5bd0cbea', '3b693ff25f', 'f45a5bfc64', 'f8fa397361', '324981930f'].map(x => I + x + '.jpg'),
  cream: ['41e3b7ff10', '71f0a38631', 'dc3bfa4f81', '2e96940691', '9e2c597c0e'].map(x => I + x + '.jpg')
};
const t = (k, label, d, max = 200, help) => ({ k, label, t: 'text', d, max, help });
const a = (k, label, d, max = 2000, help) => ({ k, label, t: 'area', d, max, help });
const img = (k, label, d, help) => ({ k, label, t: 'img', d, help });
const lines = (k, label, d, help) => ({ k, label, t: 'lines', d, max: 20, help });
const bool = (k, label, d = true, help) => ({ k, label, t: 'bool', d, help });
const url = (k, label, d, help) => ({ k, label, t: 'url', d, help });
const rows = (k, label, cols, d, max = 40, help) => ({ k, label, t: 'rows', cols, d, max, help });
const C = (k, l, t = 'text', max, o) => ({ k, l, t, max, o });

const groups = [
  { id: 'header', title: 'Header & announcement', note: 'The strip at the very top of every page, and the menu.', fields: [
    t('ann.text', 'Announcement bar', 'Complimentary shipping on prepaid orders above ₹899', 140),
    bool('ann.show', 'Show announcement bar'),
    t('brand.tagline', 'Brand tagline', 'Elevating Everyday Beauty.', 80)
  ] },


  { id: 'popup', title: 'Offer popup', note: 'A small offer window. On computers it opens when the visitor moves to leave the page; on phones after the delay below. Shown once per visitor, then again after the days you choose. It only opens if the discount code is active on the Discount codes page.', fields: [
    bool('pop.show', 'Show the popup', false),
    t('pop.k', 'Small line', 'Before you go', 40),
    t('pop.h', 'Heading', 'Take 25% off', 50), t('pop.he', 'Heading, italic part', 'your first order.', 50),
    a('pop.text', 'Text', 'Use this code at checkout. Valid on every essential and set.', 300),
    t('pop.code', 'Discount code', 'RIANYALAUNCH25', 30, 'Must match a code on the Discount codes page.'),
    t('pop.cta', 'Button', 'Shop essentials', 30),
    { k: 'pop.link', label: 'Button opens', t: 'select', d: '#shop', o: ['#shop', '#sets', '#skin-edit', '#home', '#p-cleanser', '#p-serum', '#p-cream', '#b-complete'] },
    img('pop.img', 'Photo', I + '33470e6992.jpg'),
    { k: 'pop.delay', label: 'On phones, open after (seconds)', t: 'select', d: '25', o: ['10', '15', '25', '40', '60', 'Never on phones'] },
    { k: 'pop.days', label: 'Show again to the same visitor after (days)', t: 'select', d: '7', o: ['1', '3', '7', '14', '30', '365'] }
  ] },
  { id: 'home-hero', title: 'Home · Hero', note: 'The first thing visitors see.', fields: [
    t('hero.eyebrow', 'Small line above heading', 'Thoughtful formulations · Purposeful ingredients', 90),
    t('hero.h1a', 'Heading, line 1', 'Less noise.', 40),
    t('hero.h1b', 'Heading, line 2 (italic)', 'More focus.', 40),
    t('hero.sub', 'Sub-heading', 'Thoughtful formulation for everyday radiance.', 90),
    a('hero.text', 'Supporting text', 'Every ingredient has a role. Every product has a purpose. Discover thoughtful skincare designed for simple, consistent everyday care.', 300),
    t('hero.cta1', 'Main button', 'Shop essentials', 30),
    t('hero.cta2', 'Second button', 'Take the Skin Edit', 30),
    img('hero.img', 'Hero photo (tall photo works best)', I + '33470e6992.jpg'),
    img('hero.img2', 'Small round photo', I + '3b693ff25f.jpg')
  ] },

  { id: 'home-trust', title: 'Home · Trust strip', fields: [
    lines('trust.items', 'Four short promises', ['Barrier-conscious', 'Thoughtfully formulated', 'Fragrance-free', 'Essential-oil-free'])
  ] },

  { id: 'home-ess', title: 'Home · Explore the essentials', fields: [
    t('ess.eyebrow', 'Small line', 'The essentials', 60),
    t('ess.h2', 'Heading', 'Explore the essentials', 80),
    a('ess.text', 'Supporting text', 'Purpose-built skincare essentials, each with a clear role in everyday care. Choose one to begin, or pair only what fits.', 300)
  ] },

  { id: 'home-build', title: 'Home · Build your selection', note: 'The step selector. Set prices apply automatically.', fields: [
    t('build.eyebrow', 'Small line', 'Build your ritual', 60),
    t('build.h2a', 'Heading', 'Choose your steps.', 60),
    t('build.h2b', 'Heading, italic part', 'The best price finds you.', 60),
    a('build.text', 'Supporting text', 'Prefer shopping more than one product at a time? Explore our pairings. Every essential is also available individually.', 300),
    t('build.sumk', 'Summary box label', 'Your selection', 40),
    a('build.empty', 'Text when nothing is selected', 'Tap a product on the left to add it to your bag, whether it is one essential or a pairing.', 200)
  ] },

  { id: 'home-skinedit', title: 'Home · Skin Edit teaser', fields: [
    t('se.eyebrow', 'Small line', 'Not sure where to start? Try the Skin Edit', 80),
    t('se.h2a', 'Heading', 'Let your skin', 40),
    t('se.h2b', 'Heading, italic part', 'lead the way.', 40),
    a('se.text', 'Supporting text', 'Tell us what your skin feels like, what it needs, and how you want your everyday care to feel. We’ll help you find a clear starting point with RIANYA, one essential at a time, or paired only if it fits.', 400),
    t('se.cta', 'Button', 'Start the Skin Edit', 40),
    t('se.disclaimer', 'Small note', 'For general product discovery only. Not medical advice or a skin diagnosis.', 140),
    img('se.img', 'Photo', I + '71f0a38631.jpg')
  ] },

  { id: 'home-philo', title: 'Home · Our philosophy & four pillars', fields: [
    t('ph.eyebrow', 'Small line', 'Our philosophy', 40),
    t('ph.h2a', 'Heading', 'Skincare that', 40),
    t('ph.h2b', 'Heading, italic part', 'explains itself.', 40),
    a('ph.text', 'Supporting text', 'You shouldn’t need a ten-step shelf or a chemistry degree to care for your skin. Every RIANYA formula has one defined job, plain-language ingredient roles, and zero pressure to buy more than you need.', 400),
    t('ph.cta', 'Button', 'Discover our philosophy', 40),
    t('pil.k', 'Pillars label', 'What guides every RIANYA formulation', 80),
    rows('pil.items', 'The four pillars', [C('t', 'Pillar'), C('d', 'Description', 'area', 400)], [
      { t: 'Less noise. More focus.', d: 'Clear product roles, useful information and no unnecessary complexity. We want you to understand what you are choosing and why.' },
      { t: 'Every ingredient has a role.', d: 'Each ingredient is chosen for a defined job, and we explain that job in plain language. Nothing is added just to make a label look impressive.' },
      { t: 'Synergy over shock.', d: 'A thoughtful formula considers how ingredients work together. We value balance over shock-value concentrations or exaggerated promises.' },
      { t: 'Barrier-first, always.', d: 'Comfort comes first. Every formula is built to respect the skin barrier, so everyday care feels calm, never stripped.' }
    ], 4)
  ] },

  { id: 'home-form', title: 'Home · Thoughtful formulations', fields: [
    t('fm.eyebrow', 'Small line', 'Thoughtful formulations', 50),
    t('fm.h2a', 'Heading', 'Purpose in every', 40),
    t('fm.h2b', 'Heading, italic part', 'formulation.', 40),
    a('fm.text', 'Supporting text', 'Every formulation is built around a clear purpose. We consider the role of each ingredient, how the formula works as a whole, and how the product fits into everyday skincare. No ingredient should be there just to make a label look impressive.', 500),
    rows('fm.actives', 'Key actives shown (as printed on the pack)', [C('p', 'Percent'), C('n', 'Ingredient'), C('w', 'Where')], [
      { p: '5%', n: 'Niacinamide', w: 'Serum' }, { p: '3%', n: 'Tranexamic Acid', w: 'Serum' }, { p: '2%', n: 'N-Acetyl Glucosamine', w: 'Serum' },
      { p: '2%', n: 'Ectoin', w: 'Serum · Cream' }, { p: '1.25%', n: 'Ceramide Complex', w: 'Cream' }, { p: '3.5%', n: 'Squalane', w: 'Cream' }
    ], 8),
    t('fm.cta', 'Button', 'Explore our ingredients', 40),
    img('fm.img', 'Photo', I + '3b693ff25f.jpg')
  ] },

  { id: 'home-approach', title: 'Home · Our skincare approach', note: 'Step 04 (Protect) is a future step: no product and no SPF is shown.', fields: [
    t('ap.eyebrow', 'Small line', 'Our skincare approach', 50),
    t('ap.h2a', 'Heading', 'A simple approach to', 50),
    t('ap.h2b', 'Heading, italic part', 'everyday skincare.', 50),
    a('ap.text', 'Supporting text', 'Four clear steps provide a simple framework for understanding skincare. Explore the products currently available for the first three steps.', 300),
    a('ap.s1', 'Step 01 · Cleanse text', 'Gently cleanses while helping keep skin feeling soft, calm and comfortable.', 200),
    a('ap.s2', 'Step 02 · Treat text', 'Targeted care for dullness, uneven-looking tone and dark spots.', 200),
    a('ap.s3', 'Step 03 · Restore text', 'Daily hydration and nourishment with a focus on skin-barrier comfort.', 200),
    a('ap.s4', 'Step 04 · Protect text', 'Protection is the fourth step in RIANYA’s long-term skincare architecture. Thoughtfully in development.', 200),
    t('ap.cta', 'Button', 'Explore the collection', 40)
  ] },

  { id: 'home-reviews', title: 'Home · Real experiences (reviews)', note: 'Add only real reviews from verified customers. While the list is empty, a polite placeholder is shown.', fields: [
    bool('rv.show', 'Show this section'),
    t('rv.h2', 'Heading', 'Real experiences', 50),
    a('rv.text', 'Supporting text', 'Hear from customers about their experience with RIANYA.', 200),
    rows('rv.items', 'Verified reviews', [C('name', 'Customer name'), C('city', 'City'), C('product', 'Product'), C('stars', 'Stars (1-5)'), C('text', 'Review', 'area', 600)], [], 30),
    t('rv.emptyh', 'Text while there are no reviews · heading', 'Your words will live here.', 80),
    a('rv.emptyt', 'Text while there are no reviews', 'We only publish reviews from verified RIANYA customers, never sample ratings. Tried an essential? We would love to hear how your skin feels.', 400)
  ] },

  { id: 'home-ugc', title: 'Home · RIANYA in real life', note: 'Only permissioned customer photos or creator content. Mark gifted or paid collaborations.', fields: [
    bool('ugc.show', 'Show this section'),
    t('ugc.h2', 'Heading', 'RIANYA in real life', 50),
    a('ugc.text', 'Supporting text', 'Discover how customers bring thoughtful skincare into their everyday routines.', 200),
    rows('ugc.items', 'Photos / videos', [C('img', 'Photo', 'img'), C('video', 'Video link (mp4 or Instagram, optional)', 'url'), C('by', 'Name or @handle'), C('tag', 'Disclosure (e.g. Gifted, Paid partnership)')], [], 12),
    t('ugc.cta', 'Instagram button', 'Follow @rianya.in', 40)
  ] },

  { id: 'home-edit', title: 'Home · The Radiance Edit', fields: [
    bool('ed.show', 'Show this section'),
    t('ed.h2a', 'Heading', 'The Radiance', 40), t('ed.h2b', 'Heading, italic part', 'Edit.', 40),
    a('ed.text', 'Supporting text', 'Thoughtful notes on ingredients, skin and everyday care, made to help you make more informed skincare choices.', 300),
    t('ed.cta', 'Button', 'Explore the Radiance Edit', 40)
  ] },

  { id: 'home-news', title: 'Home · Newsletter & closing', fields: [
    t('nl.h2', 'Newsletter heading', 'A little more thoughtfulness', 60),
    a('nl.text', 'Newsletter text', 'Get skincare insights, product updates and notes from RIANYA, delivered occasionally to your inbox.', 300),
    t('nl.ph', 'Email box placeholder', 'Your email address', 40),
    t('nl.btn', 'Button', 'Sign me up', 30),
    t('cl.h2', 'Closing heading', 'Elevating everyday beauty.', 60),
    a('cl.text', 'Closing text', 'Thoughtful skincare starts with purposeful choices. Explore the RIANYA collection and find the products that fit your everyday care.', 300),
    t('cl.cta', 'Closing button', 'Shop the collection', 40),
    img('cl.img', 'Closing photo', I + 'edcb537832.jpg')
  ] },

  ...['cleanser', 'serum', 'cream'].map((id, i) => {
    const D = {
      cleanser: { badge: 'Step 01 — Cleanse', short: 'A mild, pH-balanced cleanser that removes daily impurities while helping keep skin feeling soft, calm and comfortable.', concern: 'For tightness and dryness after washing.',
        about: 'A mild, pH-balanced cleanser designed to remove daily impurities while helping maintain a soft, comfortable skin feel.',
        ben: ['Gently removes daily impurities.', 'Helps keep skin feeling soft.', 'Supports a comfortable cleansing experience.'],
        claims: ['pH-balanced', 'Fragrance-free', 'Essential-oil-free'],
        key: [{ p: '0.25%', n: 'Ectoin', r: 'Supports skin comfort and helps skin cope with everyday environmental stress.' }, { p: '0.5%', n: 'Panthenol', r: 'Soothes and helps skin stay hydrated while you cleanse.' }, { p: '0.2%', n: 'Beta-Glucan', r: 'Supports comfort and hydration, so skin feels soft, not tight.' }, { p: '0.03%', n: 'Sodium Hyaluronate', r: 'Comfortable hydration and a soft after-feel once you rinse.' }, { p: 'Mild', n: 'Gentle surfactant blend', r: 'Mild cleansing agents that lift daily impurities without leaving skin stripped.' }],
        use: 'Massage a small amount onto damp skin, morning and evening. Rinse thoroughly with lukewarm water and pat dry. Follow with the rest of your everyday care.',
        suit: 'Designed for everyday use. Fragrance-free and essential-oil-free.' },
      serum: { badge: 'Step 02 — Treat', short: 'A lightweight, fast-absorbing serum formulated for a more even-looking, radiant and comfortable complexion.', concern: 'For dullness, uneven tone and dark spots.',
        about: 'A lightweight serum formulated to complement everyday skincare with targeted care for dullness and uneven-looking skin tone.',
        ben: ['Helps improve the appearance of dullness.', 'Supports a more even-looking complexion.', 'Lightweight, fast-absorbing texture.'],
        claims: ['Fragrance-free', 'pH-balanced', 'All skin types'],
        key: [{ p: '5%', n: 'Niacinamide', r: 'Vitamin B3. Helps the look of uneven tone and dullness for a smoother, more radiant-looking surface.' }, { p: '3%', n: 'Tranexamic Acid', r: 'Works on the look of dark spots and uneven tone for a more even-looking complexion.' }, { p: '2%', n: 'N-Acetyl Glucosamine', r: 'An amino sugar that pairs with niacinamide to support a more even-looking tone.' }, { p: '2%', n: 'Ectoin', r: 'Helps skin hold on to water and stay comfortable through everyday stress.' }, { p: '✓', n: 'Panthenol', r: 'Pro-vitamin B5. Soothes, softens and helps keep skin hydrated.' }, { p: 'Multi', n: 'Multi-weight Hyaluronic Acid', r: 'Hydrates at more than one depth for a plump, comfortable feel.' }],
        use: 'Apply a few drops to clean, dry skin, morning and evening. Follow with a moisturiser. In the morning, finish with a broad-spectrum sunscreen.',
        suit: 'All skin types, including sensitive skin.' },
      cream: { badge: 'Step 03 — Restore', short: 'A comforting daily moisturiser formulated to support hydration, skin-barrier care and lasting skin comfort.', concern: 'For dryness and a stressed, sensitive barrier.',
        about: 'A daily moisturiser formulated to provide hydration and support skin-barrier comfort.',
        ben: ['Helps maintain skin hydration.', 'Supports skin-barrier care.', 'Soft, supple, comfortable feel.'],
        claims: ['Fragrance-free', 'pH-balanced', 'All skin types'],
        key: [{ p: '1.25%', n: 'Ceramide Complex', r: 'Skin-identical lipids that, with cholesterol and free fatty acids, help support the skin barrier.' }, { p: '2%', n: 'Ectoin', r: 'Helps skin hold on to water and stay comfortable through everyday stress.' }, { p: '1.5%', n: 'Panthenol', r: 'Pro-vitamin B5. Soothes, softens and helps keep skin hydrated.' }, { p: '3.5%', n: 'Squalane', r: 'A light, plant-derived emollient that softens and helps seal in moisture.' }, { p: '✓', n: 'Beta-Glucan', r: 'Supports comfort and hydration.' }],
        use: 'After cleansing and serum, smooth onto face and neck, morning and evening, to moisturise and help maintain hydration.',
        suit: 'All skin types, including sensitive skin.' }
    }[id];
    const nm = { cleanser: 'Hydrating Silk Cleanser', serum: 'Radiance Revival Serum', cream: 'Silk-Shield Ceramide Cream' }[id];
    return { id: 'p-' + id, title: 'Product · ' + nm, note: 'Price and stock are changed on the Products & stock page. Product names stay fixed, as per the brand brief.', fields: [
      t(`p.${id}.badge`, 'Step badge', D.badge, 40),
      a(`p.${id}.short`, 'Short description', D.short, 300),
      t(`p.${id}.concern`, 'Concern line', D.concern, 120),
      a(`p.${id}.about`, 'About the product', D.about, 800),
      lines(`p.${id}.ben`, 'Key benefits', D.ben),
      lines(`p.${id}.claims`, 'Small tags', D.claims),
      rows(`p.${id}.key`, 'Key ingredients & their roles', [C('p', 'Percent'), C('n', 'Ingredient'), C('r', 'Role in plain language', 'area', 300)], D.key, 10),
      a(`p.${id}.use`, 'How to use', D.use, 600),
      a(`p.${id}.suit`, 'Suitable for', D.suit, 300),
      a(`p.${id}.care`, 'Precautions', 'For external use only. Patch test before first use. Avoid contact with eyes; if contact occurs, rinse well with water. Stop use if irritation occurs. Store in a cool, dry place away from direct sunlight.', 600),
      a(`p.${id}.inci`, 'Full ingredient list (text, optional)', '', 3000, 'If empty, the photo of the carton below is shown.'),
      img(`p.${id}.inciimg`, 'Ingredient list photo (carton back)', IMG[id][3]),
      t(`p.${id}.mrp`, 'MRP (₹)', '', 10, 'Maximum Retail Price as printed on the pack. e.g. 499'),
      t(`p.${id}.net`, 'Net quantity / weight', '', 30, 'As printed on the pack. e.g. 70 ml'),
      t(`p.${id}.mfg`, 'Manufactured by', '', 200, 'Name and address of the manufacturer, as on the pack.'),
      t(`p.${id}.mkt`, 'Marketed by', '', 200, 'Name and address of the marketer, as on the pack.'),
      t(`p.${id}.lic`, 'Licence / approval no.', '', 60, 'Cosmetic approval or manufacturing licence number, as on the pack.'),
      t(`p.${id}.bestbefore`, 'Best before / expiry', '', 40, 'e.g. 24 months from date of manufacture'),
      t(`p.${id}.country`, 'Country of origin', 'India', 40),
      t(`p.${id}.care_no`, 'Customer care', '', 80, 'Phone number or email, as on the pack.'),
      { k: `p.${id}.imgs`, label: 'Product photos (first one is the main photo)', t: 'imgs', d: IMG[id], max: 8 }
    ] };
  }),

  { id: 'sets', title: 'Sets & duos', note: 'Optional combinations. Set prices are changed on the Products & stock page.', fields: [
    t('sets.h1', 'Sets page heading', 'Shop sets', 60),
    a('sets.text', 'Sets page text', 'Thoughtful combinations of RIANYA essentials, brought together for customers who prefer to shop more than one product at a time.', 300),
    t('b.complete.name', 'Three-product set · name', 'The Three-Product Set', 60),
    a('b.complete.desc', 'Three-product set · description', 'Bring the three currently available RIANYA essentials together: cleanse, treat and restore. Each product can also be explored and purchased individually.', 400),
    img('b.complete.img', 'Three-product set · photo', I + '33470e6992.jpg'),
    t('b.radiance-duo.name', 'Cleanse & Radiance Duo · name', 'Cleanse & Radiance Duo', 60),
    a('b.radiance-duo.desc', 'Cleanse & Radiance Duo · description', 'Gentle daily cleansing with targeted radiance care: Hydrating Silk Cleanser with Radiance Revival Serum.', 400),
    img('b.radiance-duo.img', 'Cleanse & Radiance Duo · photo', I + 'b329c4a5ed.jpg'),
    t('b.hydration-duo.name', 'Radiance & Hydration Duo · name', 'Radiance & Hydration Duo', 60),
    a('b.hydration-duo.desc', 'Radiance & Hydration Duo · description', 'Targeted radiance care with daily hydration: Radiance Revival Serum with Silk-Shield Ceramide Cream.', 400),
    img('b.hydration-duo.img', 'Radiance & Hydration Duo · photo', I + '49e0f41f3f.jpg'),
    t('b.hydrate-duo.name', 'Cleanse & Hydrate Duo · name', 'Cleanse & Hydrate Duo', 60),
    a('b.hydrate-duo.desc', 'Cleanse & Hydrate Duo · description', 'Two everyday essentials: Hydrating Silk Cleanser with Silk-Shield Ceramide Cream.', 400),
    img('b.hydrate-duo.img', 'Cleanse & Hydrate Duo · photo', I + 'edcb537832.jpg')
  ] },

  { id: 'shop', title: 'Shop page', fields: [
    t('shop.h1', 'Heading', 'Shop essentials', 60),
    a('shop.text', 'Supporting text', 'Explore thoughtfully formulated skincare essentials, each created with a clear role in everyday care.', 300)
  ] },

  { id: 'ingredients', title: 'Ingredients page', fields: [
    t('ing.h1a', 'Heading', 'Ingredients,', 40), t('ing.h1b', 'Heading, italic part', 'with purpose.', 40),
    a('ing.text', 'Supporting text', 'We believe every ingredient should have a reason to be in a formula. Explore selected ingredients used across RIANYA products and understand the role each one plays.', 400),
    lines('ing.out', 'What we leave out (one per line)', ['No fragrance', 'No essential oils', 'No ingredients without a clear purpose', 'No shock-value concentrations']),
    rows('ing.items', 'Ingredients', [C('n', 'Name'), C('p', 'Percent / where'), C('what', 'What it is', 'area', 300), C('role', 'Role in the formulation', 'area', 300), C('why', 'Why it is included', 'area', 300), C('in', 'Products (cleanser, serum, cream)')], [
      { n: 'Niacinamide', p: '5% in the serum', what: 'A form of vitamin B3.', role: 'Helps improve the look of dullness and uneven tone for a smoother, more radiant-looking surface.', why: 'A well-studied, well-tolerated active, used at a level suited to everyday use.', in: 'serum' },
      { n: 'Tranexamic Acid', p: '3% in the serum', what: 'An amino-acid derivative.', role: 'Works on the look of dark spots and uneven-looking tone.', why: 'It pairs well with niacinamide for a more even-looking complexion.', in: 'serum' },
      { n: 'N-Acetyl Glucosamine', p: '2% in the serum', what: 'An amino sugar.', role: 'Supports a more even-looking tone alongside niacinamide.', why: 'It complements the serum’s tone-care pairing without adding harshness.', in: 'serum' },
      { n: 'Ectoin', p: '0.25% cleanser · 2% serum · 2% cream', what: 'A naturally occurring protective molecule.', role: 'Helps skin hold on to water and stay comfortable through everyday environmental stress.', why: 'Comfort matters in every step, so it appears in all three essentials.', in: 'cleanser, serum, cream' },
      { n: 'Panthenol', p: '0.5% cleanser · serum · 1.5% cream', what: 'Pro-vitamin B5.', role: 'Soothes, softens and helps keep skin hydrated.', why: 'It keeps everyday care feeling calm and comfortable.', in: 'cleanser, serum, cream' },
      { n: 'Hyaluronic Acid', p: 'Multi-weight in the serum · sodium hyaluronate in the cleanser', what: 'A humectant that attracts and holds water.', role: 'Hydrates at more than one depth for a plump, comfortable feel.', why: 'Hydration keeps active care comfortable to use every day.', in: 'serum, cleanser' },
      { n: 'Ceramides', p: '1.25% complex in the cream', what: 'Skin-identical lipids, the same kind found in the skin barrier.', role: 'Help support the skin barrier and lasting comfort.', why: 'Used with cholesterol and free fatty acids, the lipids the barrier is made of.', in: 'cream' },
      { n: 'Squalane', p: '3.5% in the cream', what: 'A light, plant-derived emollient.', role: 'Softens skin and helps seal in moisture.', why: 'It gives a rich, comfortable feel without heaviness.', in: 'cream' },
      { n: 'Beta-Glucan', p: '0.2% cleanser · cream', what: 'A sugar-based molecule (polysaccharide).', role: 'Supports comfort and hydration.', why: 'It helps skin feel soft, not tight, after cleansing and through the day.', in: 'cleanser, cream' },
      { n: 'Cholesterol', p: 'In the cream', what: 'A lipid naturally present in the skin barrier.', role: 'Works with ceramides and fatty acids to support the barrier.', why: 'Barrier lipids work best together, in balance.', in: 'cream' }
    ], 30)
  ] },

  { id: 'skinedit', title: 'Skin Edit (quiz) page', fields: [
    t('q.h1a', 'Heading', 'Let your skin', 40), t('q.h1b', 'Heading, italic part', 'lead the way.', 40),
    a('q.text', 'Supporting text', 'Tell us what your skin feels like, what it needs, and how you want your everyday care to feel. We’ll help you find a clear starting point with RIANYA, one essential at a time, or paired only if it fits.', 400),
    a('q.sun', 'Note when “daily sun protection” is chosen', 'Daily sun protection is a planned future RIANYA step and is not available yet. Until then, finish every morning with a broad-spectrum sunscreen you trust.', 300)
  ] },

  { id: 'philosophy', title: 'Our Philosophy page · top', fields: [
    t('pp.h1a', 'Heading', 'Less noise.', 40), t('pp.h1b', 'Heading, italic part', 'More focus.', 40),
    a('pp.text', 'Opening copy', 'Skincare does not need to be complicated to be considered. At RIANYA, we believe in thoughtful formulations, purposeful ingredients and products with a clear role in everyday care. We focus on what belongs in a formula and why. We value clarity over clutter, considered choices over unnecessary complexity and routines that are simple enough to use consistently.', 900)
  ] },

  { id: 'journal', title: 'The Radiance Edit (articles)', note: 'Body: one paragraph per line. Start a line with ## for a sub-heading, or - for a bullet.', fields: [
    rows('ed.items', 'Articles', [C('slug', 'Web address (short, e.g. skin-barrier)'), C('title', 'Title'), C('read', 'Read time'), C('img', 'Photo', 'img'), C('intro', 'Intro', 'area', 400), C('body', 'Article', 'area', 8000)], [
      { slug: 'skin-barrier', title: 'Understanding the skin barrier', read: '4 min read', img: I + '49e0f41f3f.jpg', intro: 'What the barrier is, the signs it is struggling, and how to help it recover.',
        body: 'The skin barrier is the outermost layer of your skin. Think of it as a brick wall: skin cells are the bricks, and lipids such as ceramides, cholesterol and fatty acids are the mortar.\n## Signs it’s struggling\nTightness after washing, stinging when you apply products, flaky patches or sudden redness can all point to a barrier that needs support.\n## How to help it recover\n- Pause strong exfoliants for a couple of weeks.\n- Wash with lukewarm, not hot, water.\n- Choose a moisturiser with ceramides, cholesterol and fatty acids, the same lipids your barrier is made of.\nWhen in doubt, do less: a gentle cleanser, a moisturiser and daily sunscreen.' },
      { slug: 'simple-routine', title: 'Building a simple skincare routine', read: '5 min read', img: I + 'b329c4a5ed.jpg', intro: 'Humid summers, dry winters, monsoon in between. How to keep one simple routine and adjust it through the year.',
        body: 'India can give you four climates in a year. You don’t need four routines. Keep a few clear steps and change how you use them.\n## Cleanse gently\nWash with a mild, pH-balanced cleanser morning and night. That squeaky, tight feeling means skin is losing water, not that it is extra clean.\n## Treat with one focused step\nPick one serum with a clear job, rather than layering several. Consistency matters more than quantity.\n## Restore, then protect\nFinish with a moisturiser that supports the barrier. In the morning, follow with a broad-spectrum sunscreen every day.\nIn humid months, use a little less moisturiser. In dry or cold months, use a little more. The steps stay the same.' },
      { slug: 'niacinamide', title: 'Understanding the role of niacinamide', read: '4 min read', img: I + '3b693ff25f.jpg', intro: 'Why this form of vitamin B3 is so widely used, and what a sensible level looks like.',
        body: 'Niacinamide is a form of vitamin B3 and one of the most widely studied skincare ingredients.\n## What it does\nIt helps improve the look of dullness and uneven tone, and supports a smoother, more radiant-looking surface.\n## Why the percentage matters\nMore is not always better. Moderate levels are generally comfortable for everyday use, which is why our serum uses 5%, paired with tranexamic acid and N-acetyl glucosamine.\n## How to use it\nApply to clean skin before your moisturiser. It sits comfortably alongside most everyday steps. Give it a few weeks of consistent use.' },
      { slug: 'ingredient-purpose', title: 'Why every ingredient needs a purpose', read: '3 min read', img: I + '33470e6992.jpg', intro: 'A long ingredient list is not a sign of a better formula. Here is how we think about it.',
        body: 'It is easy to make a label look impressive. It is harder, and more useful, to make every ingredient earn its place.\n## Our test\nFor each ingredient we ask: what is its job, how does it work with the rest of the formula, and does the product need it?\n## Balance over shock\nA thoughtful formula considers how ingredients work together, rather than relying on shock-value concentrations.\n## What this means for you\nFewer, clearer choices, and products you can understand. Every RIANYA pack prints its key actives with their percentage.' },
      { slug: 'hydration-vs-moisture', title: 'Hydration vs moisturisation: the difference', read: '3 min read', img: I + '71f0a38631.jpg', intro: 'They sound the same, but they do different jobs. Knowing the difference makes products easier to choose.',
        body: 'Hydration is about water. Moisturisation is about keeping that water in.\n## Hydrating ingredients\nHumectants such as hyaluronic acid and panthenol attract and hold water in the skin.\n## Moisturising ingredients\nEmollients and lipids such as squalane and ceramides soften skin and help reduce water loss.\n## Why you need both\nSkin that feels tight may need more water, more support to hold it in, or both. That is why a serum and a moisturiser play different roles.' }
    ], 30)
  ] },

  { id: 'faq', title: 'FAQ page', note: 'Each question sits under the category you choose.', fields: [
    t('faq.h1', 'Heading', 'Frequently asked questions', 60),
    t('faq.helph', 'Help box · heading', 'Still have a question?', 60),
    a('faq.helpt', 'Help box · text', 'Write to us and we reply within one working day. For an order, keep your order number handy.', 300),
    img('faq.helpimg', 'Help box · photo', I + 'edcb537832.jpg'),
    rows('faq.items', 'Questions', [C('q', 'Question'), C('a', 'Answer', 'area', 1200), C('cat', 'Category', 'select', 0, ['Products & ingredients', 'How to use', 'Orders & payments', 'Shipping & tracking', 'Returns & replacements'])], [
      { cat: 'Products & ingredients', q: 'Are RIANYA products fragrance-free?', a: 'Yes. Every RIANYA formula is fragrance-free and essential-oil-free, and pH-balanced.' },
      { cat: 'Products & ingredients', q: 'Are they suitable for sensitive skin?', a: 'Radiance Revival Serum and Silk-Shield Ceramide Cream are suitable for all skin types, including sensitive skin. If your skin is very reactive, patch test first.' },
      { cat: 'Products & ingredients', q: 'Where can I see the full ingredient list?', a: 'On each product page under “Full ingredient list”, and printed on the carton.' },
      { cat: 'How to use', q: 'In what order do I use the products?', a: 'Cleanse with Hydrating Silk Cleanser, treat with Radiance Revival Serum, then restore with Silk-Shield Ceramide Cream. In the morning, finish with a broad-spectrum sunscreen.' },
      { cat: 'How to use', q: 'Do I need all three products?', a: 'No. Every essential works on its own. Start with the one your skin needs most; the Skin Edit can help you choose.' },
      { cat: 'Orders & payments', q: 'Which payment methods do you accept?', a: 'UPI, cards, net banking and wallets through Cashfree’s secure checkout. Cash on Delivery is available on most pincodes. Prepaid orders save 5%.' },
      { cat: 'Orders & payments', q: 'Can I cancel my order?', a: 'Yes, any time before it is dispatched, for a full refund. Write to us with your order number.' },
      { cat: 'Shipping & tracking', q: 'How long does delivery take?', a: 'Orders are dispatched within 24 hours on working days and usually arrive in 3–5 working days. Remote pincodes may take up to 7 working days.' },
      { cat: 'Shipping & tracking', q: 'How much is shipping?', a: 'Free on prepaid orders above ₹899. Prepaid orders below ₹899 have a ₹49 shipping fee, and Cash on Delivery orders have a ₹79 COD fee.' },
      { cat: 'Shipping & tracking', q: 'How do I track my order?', a: 'Use the Track order page with your order number and the mobile number used for the order.' },
      { cat: 'Returns & replacements', q: 'Can I return a product?', a: 'For hygiene and safety reasons, opened or used skincare cannot be returned.' },
      { cat: 'Returns & replacements', q: 'My order arrived damaged or wrong. What now?', a: 'Write to us within 48 hours of delivery with your order number and a photo or unboxing video. We will send a free replacement or refund that item.' }
    ], 60)
  ] },

  { id: 'contact', title: 'Contact details', note: 'Empty fields are not shown on the website.', fields: [
    t('ct.h1', 'Contact page heading', 'We’re here to help.', 60),
    a('ct.text', 'Contact page text', 'Questions about your skin, an order or a replacement. Write to us and we reply within one working day.', 300),
    t('ct.email', 'Support email', 'hello@rianya.in', 80),
    t('ct.phone', 'Phone', '+91-8732919191', 30),
    t('ct.wa', 'WhatsApp number (10 digits)', '8732919191', 20),
    t('ct.hours', 'Support hours', '', 80, 'Example: Monday to Saturday, 10 am – 6 pm'),
    lines('ct.subjects', 'Subject options in the form', ['Question about an order', 'Question about a product', 'Replacement or damaged item', 'Something else']),
    t('biz.name', 'Business name', 'RIANYA Beauty and Lifestyle', 80),
    a('biz.addr', 'Registered address', 'Near Kankavati Hotel, Rajoda, Ahmedabad, Gujarat 382220', 200),
    t('biz.gstin', 'GSTIN', '24ABOFR7535E1ZZ', 20),
    t('meta.pixel', 'Meta Pixel ID (Facebook & Instagram ads)', '', 30, 'Numbers only, from Meta Events Manager → Data sources. Leave empty to switch the pixel off.'),
    t('meta.dv', 'Meta domain verification code', '', 120, 'From Meta Business settings → Brand safety → Domains → Meta-tag. Paste the content="…" part or the whole tag.'),
    t('seo.gverify', 'Google Search Console code', '', 120, 'Paste only the content="…" part of the google-site-verification tag (or the whole tag). Leave empty if not needed.')
  ] },

  { id: 'footer', title: 'Footer & social', fields: [
    a('ft.desc', 'Footer description', 'Thoughtfully formulated skincare, guided by purposeful ingredients and a simpler approach to everyday care.', 300),
    url('ft.ig', 'Instagram link', 'https://www.instagram.com/rianya.in/'),
    url('ft.fb', 'Facebook link', 'https://www.facebook.com/profile.php?id=61592498957404'),
    url('ft.yt', 'YouTube link (optional)', '')
  ] },


  { id: 'story', title: 'Our Story page', note: 'Founders: add a photo for each founder. Without a photo, the first letter of the name is shown.', fields: [
    t('st.k', 'Small line', 'Our story', 40),
    t('st.h1a', 'Heading', 'Two names. Two brothers.', 60), t('st.h1b', 'Heading, italic part', 'One clear purpose.', 60),
    a('st.text', 'Opening text', 'RIANYA began as a family idea and became a skincare brand built on intention: a small set of essentials, each with a clear role, made for everyday radiance.', 500),
    img('st.img', 'Top photo (tall)', I + 'edcb537832.jpg'), img('st.img2', 'Top small round photo', I + '3b693ff25f.jpg'),
    t('st.chipk', 'Photo label, small line', 'Ritika + Ananya', 40), t('st.chipb', 'Photo label, big line', 'Made for family', 40),
    t('st.n1', 'Name 1', 'Ritika', 20), t('st.n1l', 'Name 1 label', 'Daughter', 30),
    t('st.n2', 'Name 2', 'Ananya', 20), t('st.n2l', 'Name 2 label', 'Daughter', 30),
    t('st.n3', 'Brand name', 'Ri-anya', 20), t('st.n3l', 'Brand name label', 'The name we carry', 30),
    t('st.s1k', 'Section 1 · small line', 'Why “RIANYA”', 40), t('st.s1h', 'Section 1 · heading', 'A name that', 40), t('st.s1e', 'Section 1 · heading, italic part', 'means family.', 40),
    a('st.s1t', 'Section 1 · text', 'RIANYA is born from the names of two daughters, Ritika and Ananya. When it came time to name the brand, there was no question of borrowing a word from a trend. It had to be a name that meant something to us, and a reminder of who we are building it for.\nEvery pack that carries the name carries that promise: to make products we would be proud to hand to our own family.', 1500),
    t('st.s2k', 'Section 2 · small line', 'From an idea to a beginning', 50), t('st.s2h', 'Section 2 · heading', 'Built by', 40), t('st.s2e', 'Section 2 · heading, italic part', 'two brothers.', 40),
    a('st.s2t', 'Section 2 · text', 'RIANYA is a partnership between two brothers, Mahavirsinh and Brijrajsinh Chavda, who turned a shared idea into a business. We knew that a new name in a crowded beauty industry needed more than good packaging. It needed a clear purpose, and products designed with results in mind.\nSo we started small and on purpose: three skincare essentials, each with a distinct role in a simple daily routine. Cleanse. Treat. Restore. Nothing on the shelf without a reason to be there.', 1500),
    t('st.fk', 'Founders · small line', 'The founders', 40), t('st.fh', 'Founders · heading', 'The people', 40), t('st.fe', 'Founders · heading, italic part', 'behind RIANYA.', 40),
    rows('st.founders', 'Founders', [C('name', 'Name'), C('role', 'Role'), C('img', 'Photo', 'img'), C('bio', 'About', 'area', 800)], [
      { name: 'Mahavirsinh Chavda', role: 'Co-founder & Partner', img: '', bio: 'One of the two brothers behind RIANYA Beauty and Lifestyle, building a skincare brand where every product has a clear purpose.' },
      { name: 'Brijrajsinh Chavda', role: 'Co-founder & Partner', img: '', bio: 'One of the two brothers behind RIANYA Beauty and Lifestyle, building a skincare brand where every product has a clear purpose.' }
    ], 6),
    t('st.mk', 'Mission · small line', 'Skincare with a clear purpose', 50), t('st.mh', 'Mission · heading', 'Choose with', 40), t('st.me', 'Mission · heading, italic part', 'intention.', 40),
    a('st.mt', 'Mission · text', 'Our mission is to make everyday skincare more thoughtful, more purposeful and easier to understand, so you never have to chase trends or buy endless products.', 500),
    rows('st.mission', 'Mission points', [C('t', 'Title'), C('d', 'Text', 'area', 300)], [
      { t: 'Purpose over passing trends', d: 'Every ingredient has a reason, and every product has a defined role.' },
      { t: 'Thoughtful formulation', d: 'Fragrance-free, essential-oil-free and pH-balanced, with key actives printed on the pack.' },
      { t: 'Dependable quality, trust over time', d: 'We would rather grow slowly and earn lasting trust than grow for its own sake.' }], 4),
    t('st.nk', 'What next · small line', 'What comes next', 40), t('st.nh', 'What next · heading', 'Growing,', 40), t('st.ne', 'What next · heading, italic part', 'carefully.', 40),
    a('st.nt', 'What next · text', 'We hope RIANYA becomes a trusted name in modern beauty. In time we may add more everyday beauty and personal care essentials, but only when each one offers a better choice and has a clear role to play.', 600),
    t('st.ck', 'Closing · small line', 'From our family to yours', 50), t('st.ch', 'Closing · heading', 'Your skin. Your ritual.', 50), t('st.ce', 'Closing · heading, italic part', 'Your time.', 40), t('st.cta', 'Closing · button', 'Shop the essentials', 40)
  ] },

  { id: 'philosophy2', title: 'Our Philosophy page · rest of page', fields: [
    img('pp.img', 'Top photo (tall)', I + '33470e6992.jpg'), img('pp.img2', 'Top small round photo', I + '71f0a38631.jpg'),
    t('pp.chipk', 'Photo label, small line', 'Three essentials', 40), t('pp.chipb', 'Photo label, big line', 'One clear role each', 40),
    t('pp.ak', 'Approach · small line', 'The RIANYA approach', 40), t('pp.ah', 'Approach · heading', 'Cleanse. Treat.', 40), t('pp.ae', 'Approach · heading, italic part', 'Restore.', 40),
    a('pp.at', 'Approach · text', 'Three steps, each with one clear job. Use one, two or all three: choose how much care your day calls for.', 400),
    t('pp.ik', 'Intention · small line', 'Made with intention', 40), t('pp.ih', 'Intention · heading', 'Choosing what', 40), t('pp.ie', 'Intention · heading, italic part', 'matters.', 40),
    a('pp.it', 'Intention · text', 'Good skincare is not about doing more. It is about choosing what matters and doing it well. We keep our approach focused so your routine stays simple and easy to maintain.\nEach formula starts with a clear purpose, considered ingredients, balanced textures and a deliberate approach to daily care.', 1200),
    t('pp.sk', 'Standard · small line', 'The RIANYA standard', 40), t('pp.sh', 'Standard · heading', 'What we', 40), t('pp.se', 'Standard · heading, italic part', 'choose.', 40),
    rows('pp.std', 'Standard points', [C('t', 'Title'), C('d', 'Text', 'area', 300)], [
      { t: 'Purposeful ingredients', d: 'Each ingredient has a reason, and each product has a defined role.' },
      { t: 'Considered formulation', d: 'Every formula is developed with pH, texture, ingredient compatibility and daily use in mind.' },
      { t: 'Skin-comfort focused', d: 'Moderate active levels with supportive ingredients, for comfortable, consistent use.' }], 4),
    t('pp.xk', 'Leave out · small line', 'The exclusion code', 40), t('pp.xh', 'Leave out · heading', 'What we', 40), t('pp.xe', 'Leave out · heading, italic part', 'leave out.', 40),
    rows('pp.exc', 'What we leave out', [C('t', 'Title'), C('d', 'Text', 'area', 300)], [
      { t: 'No added fragrance or essential oils', d: 'Every formula is fragrance-free and essential-oil-free.' },
      { t: 'No unnecessary complexity', d: 'If an ingredient has no clear purpose, it does not go in.' },
      { t: 'No harsh cleansing', d: 'Our cleanser is built around gentle cleansing and everyday comfort.' }], 4),
    t('pp.yk', 'Simple · small line', 'Intentionality over excess', 40), t('pp.yh', 'Simple · heading', 'Simple,', 40), t('pp.ye', 'Simple · heading, italic part', 'every day.', 40),
    rows('pp.sim', 'Simple points', [C('t', 'Title'), C('d', 'Text', 'area', 300)], [
      { t: 'Purpose in every step', d: 'Each product has a clear role, with no unnecessary repetition.' },
      { t: 'Cohesive across categories', d: 'Products fit together in one simple routine, and you choose how much care your day needs.' },
      { t: 'Calm, daily repetition', d: 'Consistency matters most. Pleasant textures and simple rituals make daily care easy to keep up.' }], 4)
  ] },

  { id: 'policies', title: 'Policy pages', note: 'Shipping, returns, privacy and terms. Each item is one heading with its text. Please have these checked by your legal adviser.', fields: [
    t('pol.date', 'Last updated date', '5 December 2026', 40),
    a('pdp.ship', 'Shipping & returns text on every product page', 'Dispatched within 24 hours on working days and usually delivered in 3–5 working days. Free shipping on prepaid orders above ₹899.\nOpened skincare cannot be returned for hygiene reasons; if anything arrives damaged or wrong, write to us within 48 hours for a free replacement.', 800),
    rows('pol.shipping', 'Shipping policy', [C('h', 'Heading'), C('t', 'Text', 'area', 2000)], [
      { h: 'Dispatch', t: 'Orders are packed and dispatched within 24 hours on working days (Monday to Saturday). Orders placed on Sundays or public holidays ship the next working day.' },
      { h: 'Delivery time', t: 'Most orders arrive within 3–5 working days across India. Remote pincodes and the North-East may take up to 7 working days.' },
      { h: 'Shipping charges', t: 'Free shipping on prepaid orders above ₹899. Prepaid orders below ₹899 have a ₹49 shipping fee. Cash on Delivery orders have a ₹79 COD fee.' },
      { h: 'Tracking', t: 'Once your parcel ships, you receive tracking details. You can also track it any time on our Track Order page with your order number and mobile number.' },
      { h: 'Failed delivery', t: 'If a delivery fails because the address is incomplete or no one is available after three attempts, the parcel returns to us. We will contact you to arrange re-delivery; shipping may be charged again.' }], 20),
    rows('pol.refund', 'Returns & replacements policy', [C('h', 'Heading'), C('t', 'Text', 'area', 2000)], [
      { h: 'Our approach', t: 'For hygiene and safety reasons, opened or used skincare cannot be returned. We do want you to be happy with every order, so please reach out if anything is wrong.' },
      { h: 'Damaged, leaking or wrong items', t: 'Write to us within 48 hours of delivery with your order number and a photo or unboxing video. We will send a free replacement or, if you prefer, a full refund for that item.' },
      { h: 'Cancellations', t: 'You can cancel an order any time before it is dispatched for a full refund. Once shipped, it can no longer be cancelled.' },
      { h: 'How refunds are paid', t: 'Prepaid orders are refunded to the original payment method within 5–7 working days of approval. Cash on Delivery orders are refunded by UPI or bank transfer to details you share with us.' },
      { h: 'Not covered', t: 'Change of mind on opened products, products bought from other sellers, and damage caused after delivery.' }], 20),
    rows('pol.privacy', 'Privacy policy', [C('h', 'Heading'), C('t', 'Text', 'area', 2000)], [
      { h: 'What we collect', t: 'When you place an order or contact us, we collect your name, mobile number, email address, delivery address and order details. When you browse, we record basic, anonymous visit information such as pages viewed and device type.' },
      { h: 'How we use it', t: 'To process and deliver your order, send order and shipping updates, answer your questions and improve our website. With your consent, we also send our newsletter.' },
      { h: 'Payments', t: 'Online payments are processed by Cashfree on a secure, PCI-DSS compliant checkout. RIANYA never sees or stores your full card, UPI PIN or net-banking details.' },
      { h: 'Who we share it with', t: 'Only with the partners needed to serve you: our website host, Cashfree (payments) and our courier partner (delivery). We do not sell your personal data.' },
      { h: 'Cookies and storage', t: 'We use your browser’s storage to keep your bag, wishlist and preferences. We do not use advertising cookies.' },
      { h: 'Your choices', t: 'You can ask to see, correct or delete your personal data, and unsubscribe from emails at any time by writing to us.' },
      { h: 'Contact', t: 'For privacy questions, write to the support email listed on the Contact page.' }], 20),
    rows('pol.terms', 'Terms of service', [C('h', 'Heading'), C('t', 'Text', 'area', 2000)], [
      { h: 'About these terms', t: 'By using www.rianya.in or placing an order, you agree to these terms. The website is operated by RIANYA Beauty and Lifestyle.' },
      { h: 'Products and use', t: 'Our products are cosmetic skincare for external use only. Patch test before first use, avoid contact with eyes, and stop use if irritation occurs. Product information is for general guidance and is not medical advice.' },
      { h: 'Prices and availability', t: 'All prices are in Indian Rupees and include applicable taxes. Prices, offers and stock can change without notice. If an item becomes unavailable after you order, we will contact you and refund that item.' },
      { h: 'Orders', t: 'Your order is confirmed when you receive an order confirmation. We may cancel orders that look fraudulent, have pricing errors, or cannot be delivered to the address given.' },
      { h: 'Discount codes', t: 'Only one discount code can be used per order. Codes have no cash value and may be withdrawn at any time.' },
      { h: 'Intellectual property', t: 'The RIANYA name, lotus logo, product photography and website content belong to RIANYA Beauty and Lifestyle and may not be copied without permission.' },
      { h: 'Governing law', t: 'These terms are governed by the laws of India. Courts at the city of RIANYA’s registered office have jurisdiction.' }], 20)
  ] },

  { id: 'track', title: 'Track order page', fields: [
    t('tr.h1a', 'Heading', 'Track your', 40), t('tr.h1b', 'Heading, italic part', 'order.', 40),
    a('tr.text', 'Text', 'Enter your order number and the mobile number used for the order.', 300)
  ] },


  { id: 'emails', title: 'Customer emails', note: 'Emails sent to customers who give an email address at checkout. Use {name} for the customer’s first name and {order} for the order number.', fields: [
    t('em.c.subject', 'Order confirmation · subject', 'Thank you for your order {order}', 90),
    t('em.c.k', 'Order confirmation · small line', 'Thank you for your order', 60),
    t('em.c.h', 'Order confirmation · heading', 'Thank you, {name}.', 80),
    a('em.c.text', 'Order confirmation · text', 'Your RIANYA order has been received. We’ll share an update when it is prepared and dispatched.', 600),
    t('em.d.subject', 'Dispatch · subject', 'Your RIANYA order {order} is on its way', 90),
    t('em.d.k', 'Dispatch · small line', 'Your order is on its way', 60),
    t('em.d.h', 'Dispatch · heading', 'It’s on its way, {name}.', 80),
    a('em.d.text', 'Dispatch · text', 'Your order has been dispatched. Use the tracking link below to follow its delivery.', 600),
    a('em.foot', 'Footer text in every email', 'Questions? Simply reply to this email, or write to us from the Contact page on rianya.in.', 400)
  ] },
  { id: 'pages', title: 'Extra pages', note: 'Create new pages. Each page gets the address rianya.in/pages/<web address>. Body: one paragraph per line, ## for sub-heading, - for bullet.', fields: [
    rows('pages.items', 'Pages', [C('slug', 'Web address (short, e.g. gifting)'), C('title', 'Title'), C('img', 'Photo (optional)', 'img'), C('intro', 'Intro', 'area', 400), C('body', 'Page text', 'area', 12000), C('footer', 'Show link in footer', 'bool')], [], 20)
  ] }
];

const fields = {};
groups.forEach(g => g.fields.forEach(f => { fields[f.k] = f; }));
module.exports = { v: 1, groups, fields };
