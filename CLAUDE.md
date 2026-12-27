# CLAUDE.md

Guidance for Claude Code when working in this repository.

## What this is

A static site built with Astro, plus one Vercel Function for the enquiry form. The homepage runs a Three.js model of central Tallinn. Commands are in README.md.

## Layout

- `src/content/` holds all wording, English (`en`) and Estonian (`et`) side by side. Change both.
- `src/components/` holds page bodies, shared by `src/pages/` (English) and `src/pages/et/` (Estonian).
- `src/city/app.js` handles the page: scroll, controls, state, starting and stopping the 3D.
- `src/city/scene.js` handles Three.js: geometry, materials, light. It loads only after the page does.
- `src/city/sun.js`, `geo.js`, `traffic.js` and `life.js` are pure functions, covered by `tests/`.
- `api/contact.js` is the enquiry endpoint. It is CommonJS, so keep `"type": "module"` out of `package.json`.
- `tools/` rebuilds the city data (`build-buildings.py` for buildings; `fetch-overture.py`, then `build-city.py` for streets, water, parks, trees, lamps and crossings; `build-traffic.py` for the road network) and the stills (`stills.mjs`). Rerun the stills after changing how the model looks.
- `res/` and `images/` hold media from the previous site. They are not published. The project images in `public/work/` were made from `res/`.

## Rules

- Never add clients, numbers, awards, testimonials or results that 3DXENON has not confirmed.
- Label simulated content as illustrative. Never present it as live data or an engineering analysis.
- Project images and videos are the ones the previous site showed for each project. The six services are equal: same card, own title and picture (`ServiceCards.astro`). Do not add others, or client logos, without 3DXENON's approval.
- Add any new dataset, font or library to the licence table in `src/components/Data.astro`.
- The page must stay complete without WebGL and with reduced motion. Never intercept scrolling.
- Orange is for the call to action and for whatever the visitor has added to the city. Do not use it elsewhere.
- Three colours carry the look: petrol for the theme, a cooler blue for the ground of the model, sand for the top bar. The pale buildings stand out against them; other pages use a pale tint of the petrol. Overlays on the model use the variables in `site.css` and turn darker only after sunset. Keep overlays small and see-through: one text card and one control bar per scene.
- The projects in `src/content/work.js` are not in Tallinn. Keep them on the Work page and never place them on the model.

## How the model works

- Coordinates are metres from 59.4385 N, 24.7540 E: x east, y up, -z north. Data files use +y for north.
- `public/city/buildings.json` stores roof faces (Estonian open licence) and `tallinn.json` stores the OpenStreetMap layers (ODbL). Keep them separate. Walls and triangles are made in the browser.
- The proposed building's shadow is calculated exactly in the shader, so it can be tinted and wiped without a second shadow map.
- Drawing happens only when something changes. If the frame rate drops, the resolution is lowered.
- Devices without a GPU get the stills. Add `?3d=1` to force the model, as the tests do.
