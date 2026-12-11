# Touch Mapper Studio

A Material UI / React / Three.js editor for collaborative tactile-map prototypes.
The Python CLI is unchanged. Import its STL into the editor to add electronics
features, or start from the illustrative (not geographically surveyed) campus.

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
Wrangler creates the `MapProject` SQLite Durable Object class via migration `v1`.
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
tool does not generate Braille, certify accessibility or verify navigation routes.

AGPL-3.0-only, as in the parent repository.
