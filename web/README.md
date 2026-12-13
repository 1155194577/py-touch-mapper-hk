# Touch Mapper Studio

A Material UI / React / Three.js editor for collaborative tactile-map prototypes.
The Python CLI is unchanged. Import its STL into the editor to add electronics
features, or start from the illustrative (not geographically surveyed) campus.

## Simple mode

The editor opens in three steps; Advanced editor keeps the same shared project.

1. Search a Hong Kong address (Nominatim) and import nearby OpenStreetMap building
   footprints/paths (Overpass, with a small bounded OSM API fallback during outages), upload a PNG/JPEG floor plan, use the sample or
   start blank. Images are references: trace the walls/paths that should print.
   Backup imports warn that crossing paths may be missing; this guidance stays
   with the map attribution and exported plan so it survives sharing/reloading.
2. Click talking spots, write Cantonese and optional English, and copy each
   automatically hosted NFC page URL. Pins and dimensions stay in Advanced mode.
3. Test audio, inspect the 3D preview and download the map, NFC covers, and tag
   URLs with audio text. Write URLs with a separate NFC-writing app.

Choose Braille, enter Traditional Chinese/plain text, review its Jyutping reading,
then click a clear map area. Chinese uses CanCLID's `to-jyutping` dictionary (MIT)
and the [Hong Kong Cantonese Braille tables](https://en.wikipedia.org/wiki/Cantonese_Braille),
including checked-tone signs. Correct names/polyphones with the Jyutping override.
Unsupported characters block generation rather than silently disappearing.
English uses uncontracted letter-by-letter Braille.

Preview and STL share six-dot geometry: 1.5 mm diameter, 2.5 mm dot pitch,
6 mm cell advance, 10 mm line advance and 0.7 mm domes. Labels wrap at 24 cells;
overlapping raised features and overhanging labels block printing. Check readings
and print tolerances with a Cantonese Braille reader before production.

### Hosted NFC audio pages

Each NFC spot automatically gets its own random 96-bit `/n/<token>` URL, stable
across edits and deployments. Public pages contain only the map title, spot name,
bilingual descriptions and timestamp — never the edit URL, assets or other spots.
Edits update pages; deleting a spot retires its URL with HTTP 404.

Mobile pages have explicit Cantonese/English play and stop buttons, screen-reader
status and readable transcripts. Audio uses installed device speech voices, not
hosted MP3 recordings. Missing Cantonese voices show guidance instead of
substituting Mandarin. Opening requires internet; playback needs a user gesture.

## Run

Node.js 24 is supported. No pre-commit hooks are configured in this repository.

```sh
cd web
npm ci
npm run build
npm start
# http://localhost:8787 — assets, API, Durable Objects and WebSockets together
```

For hot reload, keep `npm start` running and run `npm run dev` in another terminal.
Vite proxies the API and WebSocket to port 8787. `npm test` exercises real Manifold
geometry, dimensions, hardware plans and field-level collaborative operations.

## Deploy to Cloudflare

```sh
CLOUDFLARE_API_TOKEN=… npm run deploy
```

The token needs Workers Scripts, Workers Durable Objects and account access.
Wrangler creates `MapProject` via migration `v1` and `AudioPage` via additive migration `v2`.
Static assets and the collaboration API share one origin. State and STL uploads
persist in Durable Object storage across deployments; do not delete the binding.
The deployment is independent of a Devin session or a local dev server.

## Collaboration and access

Opening `/` creates a project with a cryptographically random 128-bit identifier.
Share the project URL to edit together, without accounts. **The URL is an edit
capability**, not a public read-only link. There is no sign-in, permission system,
link revocation or version history. Do not put sensitive information in a shared
project. Referrer headers are disabled. Concurrent operations are serialized on
the server; edits to different objects/fields merge, and the latest edit to the
same field wins. Editing pauses offline; there is no offline queue. Reconnecting
loads authoritative saved state, so the UI never pretends offline work was saved.

## Print and electronics workflow

- STL export Boolean-unions relief into a base, then subtracts NFC and touch
  cavities using Manifold3D. Units are millimetres. Do not scale after choosing
  real-world tag dimensions. Invalid dimensions block export.
- Default NFC pockets open underneath. Have the factory print the map and the
  separate cover STL. Insert the tag yourself, then glue the disc into the pocket.
  `clearance` is the **diametral** difference between pocket and cover, not a
  retention feature. Test fit; this is a glue-in cover, not a proven snap fit.
  Available tag thickness = cavity height − cover thickness.
- An optional enclosed NFC cavity leaves a floor and roof. The hardware JSON
  reports the cavity-top height and an estimated layer to pause before. **STL
  cannot encode a pause**. Add the correct pause in the printer's slicer before
  the roof's first extrusion. First-layer heights, adaptive layers and slicer
  indexing affect the estimate. Confirm the sliced preview and bridge performance.
- Touch-pad pockets open underneath with a configurable plastic cover (default
  1 mm) and straight open-bottom wire channels to the south edge. Apply copper
  tape and wire it after printing. Avoid placing pads under raised geometry:
  relief adds to the effective cover thickness. Wires can share a channel; check
  routing and insulation before fabrication.
- GPIO choices are native touch pins on the **original ESP32**, not ESP32-C3/C6.
  The JSON exports assignments, NFC payloads and audio descriptions. It is not
  firmware. Tag programming, threshold tuning, audio output and power are separate.
- Simulation treats hover/click as touch and uses browser speech synthesis after
  a user gesture. It does not emulate capacitance, RF range, noise or actual GPIO.
- Labels, coloured smart markers and NFC outlines in the preview are annotations.
  They are not added to a pocket's printed top surface. The preview is not a
  slicer: inspect the exported underside/cavities in your slicer.

Import up to ten STL assets (5 MB each) per project. Imported meshes should be
closed solids: invalid geometry is rejected at export, not silently repaired.
The mesh is centred and fitted to the base, then fused on top of it. A source STL
with its own base therefore adds that thickness; adjust import height/base as
needed. Project JSON stores editable settings but not STL bytes; those remain in
the shared project, so retain original STL files for moving between projects.

Prototype tag fit, covers, NFC read range, wire routing and capacitive response
before a production run. Test tactile symbols and spacing with blind users. This
tool generates Braille but does not certify accessibility or verify navigation routes.

AGPL-3.0-only, as in the parent repository.
