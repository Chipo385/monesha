# Monesha Precision Tech — website

Landing site for Monesha Precision Tech: agricultural spatial intelligence for Zambian
cultivation, orchards and agroforestry. Survey → Model → Engineer → Watch.

Plain HTML, CSS and JavaScript modules. No build step.

## Run locally

```bash
cd /Volumes/KINGSTON/Projects/Monesha
python3 -m http.server 5173
```

Open http://localhost:5173. (It must be served over HTTP; opening `index.html` directly
from the disk blocks the JavaScript modules.)

## Settings

All contact details live in **`js/config.js`**:

| Setting        | What it does                                                                 |
| -------------- | ---------------------------------------------------------------------------- |
| `email`        | Shown on the contact sections and footer; forms open the visitor's mail app  |
| `whatsapp`     | Digits in international format; adds a "Message us on WhatsApp" link         |
| `social`       | Facebook, X, Instagram and LinkedIn page links; icons show when set           |
| `formEndpoint` | A JSON form backend (e.g. Formspree). Forms then send in the page            |

With nothing set, forms copy a summary to the clipboard so no enquiry is lost while testing.
Both forms validate fields inline and carry a hidden spam trap (`_gotcha`).

## Structure

```
index.html            home page markup and copy
explore.html          the survey up close: 3D viewer, groundwater cut-away, crop fit, drip-line design, watch, under the canopy
careers.html          careers page: values, roles, hiring process, application form
platform.html         Watch platform demo: KPIs, farm map, alerts, vigour chart, fields, visits
404.html              not-found page (paths assume the site lives at /monesha/)
css/styles.css        design tokens (dark + light "survey sheet" theme) and site styles
css/preview.css       home and Explore layout, survey viewer, method and service cards
css/platform.css      platform demo styles
js/config.js          contact email, WhatsApp number, form endpoint
js/common.js          shared: nav (active section, mobile menu), reveal, contact links, forms
js/main.js            home and Explore: survey views, method steps, crop fit, alerts, before/after, contact
js/farm3d.js          Three.js survey viewer: laser points, bare earth, views, underground, drone, tools
js/careers.js         careers page: role filter, apply buttons
js/platform.js        platform demo: simulated season data, chart, tables, map
js/preview.js         service card hover
js/assistant.js       site assistant: fixed answers in the browser, no AI service or cost
js/suitability.js     illustrative crop scoring model
assets/farm/          survey data for the viewer, and stills of it for cards and fallbacks
assets/logo.svg       favicon (rounded flight-lines eye on a dark tile)
assets/icons/         PNG app icons (generated)
assets/og.jpg         social preview card, 1200×630 (generated)
assets/logo/          logo files and concepts (open index.html to compare)
site.webmanifest, robots.txt, sitemap.xml
tools/                og.html, icon.html and build-assets.sh; tools/farm/ builds the survey data (this drive only, ignored by git)
docs/BRIEF.md         brand, content and confidentiality rules (this drive only, ignored by git)
docs/BUSINESS.md      business plan (internal: on this drive only, ignored by git)
reference/            old Stitch export and AI renders (local only, not in git)
```

Three.js 0.160.0 is loaded from jsDelivr through the import map in `index.html`.
Fonts come from Google Fonts.

## Performance

All 3D views show one real survey (`assets/farm/`, about 7 MB in all, 4.9 MB of it the laser
points at 7 bytes each). Point colour and vigour are read from the aerial image on the GPU, so
the point file carries only position and height. The points download once per page, start
straight away, stream in, and are shared by every view on the page. Phones use the first 300k
points (the file is shuffled, so any prefix is an even sample). Views build only when they near
the screen, stop rendering when scrolled away, and cap the pixel ratio at 1.5 (1.25 on phones).

## Low-data mode

Stills of each view (`assets/farm/*.webp`) show first. The live 3D loads when it nears the
screen, unless the visitor has Data Saver on, is on a 2G connection, or has switched on
"Low-data mode" in the footer; then the stills stay and each section view has a "Load 3D
view" button.

## Design system notes

- **Data colours** read by lightness, not hue, so they work with colour-blindness:
  crop vigour runs light straw → deep green, moisture sand → deep blue. Chart series use
  three validated hues (blue, orange, aqua), always with a legend and direct labels.
- **Status** (on track / watch / act now) always pairs an icon and a word with the colour.
- **Type**: Inter Tight for text and labels; JetBrains Mono only for data and figures;
  Instrument Serif italic for one emphasised phrase per heading.
- **Earth palette** (`--laterite`, `--miombo`, `--river`, `--grass`) for illustration and
  print, never for encoding data. **Light theme**: add `data-theme="sheet"` (used for the
  report sample and the platform's Light switch).

## Regenerating the preview image and icons

After changing the logo, with the local server running (survey data and stills: `tools/farm/README.md`):

```bash
./tools/build-assets.sh
```

## Deploying (GitHub Pages)

The URLs in the `<head>` of both pages, `robots.txt`, `sitemap.xml` and `404.html` assume
`https://chipo385.github.io/monesha/`. If the site moves to its own domain, search and
replace that address, set `<base href="/">` in `404.html`, and add a `CNAME` file.

## To do before going live

- `js/config.js`: email is set (temporary Gmail, to be replaced by a business address; also update it in the structured data in `index.html`). Still to add: `whatsapp`, `social`, `formEndpoint`.
- Team photos and credentials for the About section (real people build trust when there are no testimonials yet).
- **Imagery**: every farm visual comes from one real laser survey of a farm outside Zambia,
  labelled as example data. Replace it with the first own drone survey through `tools/farm/`.
- **Problem-strip figures** come from the business plan's market research. Keep the
  sources on file.
- Analytics, if wanted (a privacy-friendly one such as Plausible needs no cookie banner).
