# River Edge — geospatial, 3D and owner details: integration pack

> **SUPERSEDED IN PART (7 Dec 2026 — Admin Map Editor).** The GPS corner-capture and
> automatic satellite **re-fit** engine described in §2.2, §2.3 and §7 has been
> **removed**. There is no `lib/geo-fit.js`, no `GeoFit` table, no
> `/api/plots/[id]/coordinates` route, no member GPS corner readings, and no
> `PlotOwnerDetail.corners` / coordinate-lock columns. Layout is now placed and shaped
> **by hand** in a Leaflet + geoman **Admin Map Editor** inside the Workstation Plots
> tab (`components/ws/MapEditor.jsx`), over Esri World Imagery.
>
> What replaced it:
> - Erven are reshaped/recoloured/re-priced by any `plots:manage` role; a reshape saves
>   via `PUT /api/plots/[id]/geometry` (`PlotGeometry.geomSource = SURVEYED`).
> - Roads/dams/open space are `PlanFeature` rows drawn and edited through
>   `POST|PUT|DELETE /api/geo/features`.
> - `PlotGeometry` and `PlanFeature` each gained a nullable `color` column.
> - **Only the Main Administrator (`SUPER_ADMIN`)** may create a new erf or permanently
>   delete one, via the new `plots:create` / `plots:delete` permissions (not in
>   `ALL_PERMS`), enforced in the UI and again in `POST /api/plots`,
>   `DELETE /api/plots/[id]` and `DELETE /api/plots/bulk`.
> - The 3D views, the public `/site-plan` and the member owner-detail house massing are
>   unchanged.
>
> Everything below about re-fits, GPS corners, `GeoFit` and the coordinates routes is
> historical and no longer reflects the code.

**Return pack for the Qoder handoff of 3 Dec 2026 (snapshot `589c051`).**

This pack covers Workstream A (A2–A7 of `08-task-brief.md`), plus the access model the Trust set on 3 Dec 2026. Every file is whole and labelled NEW or REPLACES. It was checked by merging it into the snapshot and running `NEXT_DIST_DIR=.next-prod next build`, which built cleanly. See §9 for what that run could not cover.

---

## 1. Decisions this pack carries

These come from the project owner on 3 Dec 2026. They change three settled items in `00-READ-ME-FIRST.md`, so the reviewer should confirm them with the Trust before merging.

| Item | Was (handoff rule) | Now |
|---|---|---|
| Plot data on the public site (rule 13) | No public plot map, list or counts | **Public 2D site plan** at `/site-plan`. It shows erf number and *available / not available* only. An available erf also shows its block, size and asking price, which the enquiry form needs. Holders, prices of taken erven, and the reserved/sold difference are never sent. |
| Rezoning wording (rule 14) | Never "approved" | **Rezoning to Residential Zone 4 approved.** This pack does *not* edit the public wording, because the approval date, BCMM reference and any conditions are not in hand. §8 lists every place that has to change. |
| Source of truth for plot numbers and geometry | `lib/plan-layout.js` (216 erven) | The **updated site plan** (221 shapes: 218 numbered, 3 unnumbered), fitted to satellite imagery and GPS. §6 reconciles the two lists. |

**Access model:**

- **Public:** 2D site plan, availability only.
- **Members:** their own erf only, meaning plans, a 3D render and information. Neighbours appear as unlabelled blocks.
- **Member entry:** a member enters their details **once**, and submitting locks them. Staff unlock them for amendments.
- **Coordinates:** members and staff enter corner coordinates, and the map adjusts. Once staff **lock** a plot's coordinates, only staff can revise them.
- **Staff:** see everything, within their existing role permissions.

---

## 2. Design

### 2.1 Geometry lives beside Plot, not on it

The brief proposed new columns on `Plot`. This pack uses a separate `PlotGeometry` table (1:1 on `plotId`) instead. The generated client selects every column of a model, so a new `Plot` column would have to exist before *every* Plot read: the portal, members, reports and the public project page. That is the cold-start race that `lib/prisma.js` already works around.

A side table is read only by the routes that include it. No existing query changes, and only the new routes await `ensureGeospatialTables()`. `Plot.x` / `Plot.y` are untouched, and the legacy map still uses them.

New tables (all WKT in EPSG:4326 TEXT, no PostGIS):

| Table | Purpose |
|---|---|
| `PlotGeometry` | Stores one erf's shape and its quality. `boundaryWkt` is what every map draws. `baseWkt` is the derived shape as imported, and every re-fit starts from it, so re-fits never compound. `geomSource` is `DERIVED`, `GPS` or `SURVEYED`. |
| `FarmBoundary` | The farm outline. A surveyed outline replaces the derived one as soon as it is imported. |
| `PlanFeature` | Roads (with reserve width), dams, open space, pencil-shaded areas and unnumbered erven. These replace `PLAN_DECOR` on the true-scale map. |
| `GeoFit` | One row per re-fit: kind, coefficients, plots used, RMS error, maximum shift. |
| `PlotOwnerDetail` | What a member enters about their erf: house massing, GPS corner readings and notes. It also holds staff-only `modelUrl`, the submit/lock/unlock state, and the coordinate lock. |

### 2.2 How the map adjusts to coordinates

1. **Entering corners:** a member (on site, using "Use my location") or a staff member enters corner readings.
   - They appear at once as a **dashed purple outline**, on that member's 3D view and on the staff map.
   - Nothing else moves yet, so one bad phone reading cannot shift everyone's map.
2. **Checking:** staff press *Check corners*. The standard is the one the Trust set: three or more readings per corner, all within 5 m of each other, at 5 m accuracy or better. Each corner is also paired to the mapped shape's nearest vertex, and a corner more than 15 m away is flagged.
3. **Locking:** staff press *Lock corners and re-fit the map*, with a password confirmation.
   - The erf's shape becomes its GPS shape, and `geomSource` becomes `GPS`.
   - Every `DERIVED` shape, road, dam and the boundary is then re-fitted from its `baseWkt`. The fit grows with how spread out the locked plots are:
     - One plot, or plots within 150 m of each other: **shift only**.
     - Two or more plots at least 150 m apart: **shift, turn and scale**.
     - Four or more plots spanning 250 m both ways: **full affine**.
   - This rule came out of testing on plot 24's real readings. A similarity fit from that one plot rescaled the estate by 10% and moved the far side 54 m. Shift-only moves everything 3.5 m, which is right for one plot.
4. **After locking:** the member's form refuses corner changes (`409`), even if staff unlock their other details. Staff can revise the corners by locking new ones, or *Undo the lock* to return the plot to its derived shape and re-fit.
5. **What never moves:** `GPS` and `SURVEYED` shapes are never moved by a re-fit or by a later derived import. Only their `baseWkt` updates.

### 2.3 Who sees what (decided where rows are selected, in `lib/site-geo.js`)

| Audience | Route | Gets |
|---|---|---|
| Public | `GET /api/public/site-map` (rate-limited, CDN-cached 5 min) | Boundary, roads, dams, open space; per erf: number, shape, `available`. Available erven only: block, size, price. |
| Member | `GET /api/portal/site`, `PUT /api/portal/plot-details` | Their own erven in full, with their details. Every other erf as `{ ring }` only, with no number or status. The member id always comes from the session. |
| Staff (`plots:view`) | `GET /api/plots`, `GET /api/geo`, `GET /api/plots/[id]/owner-details` | Number, block, status, geometry and fit; owner details. |
| Staff (`plots:manage`) | `POST/DELETE /api/plots/[id]/coordinates`, `PUT /api/plots/[id]/owner-details` | Lock or unlock corners, unlock or lock details, edit details. Password confirmation on every write. |
| Administrators (`plots:manage` + `settings:manage`) | `POST /api/geo/import` | GeoJSON import: a dry run first, then a confirmed write and re-fit. |

### 2.4 A7: `GET /api/plots` projection (decided)

- **List route:** narrowed to `member: { id, fullName }`. No screen that lists plots uses the email or phone. This route answers Operations / Site Manager, so contact details stay on `/api/members` behind `lib/popia.js`.
- **Detail route:** `GET /api/plots/[id]` had a more serious problem. `member: true` returned the holder's **bcrypt hash** and **photo Blob URL** to any `plots:view` role, along with payments and inquiries to Operations / Site Manager. It now selects named fields for finance roles, and gives the `MEMBER_CONTACT_SELECT` projection with no payments or inquiries to everyone else.

---

## 3. Files

All paths are repository-relative.

| Path | Status | What |
|---|---|---|
| `lib/geo.js` | NEW | WKT, area, centroid, point-in-polygon, the local metre plane, the affine/similarity/shift fits, Lo27 ↔ WGS84 (checked against proj4 to 0.05 mm), the GPS corner checks |
| `lib/geo-fit.js` | NEW | `refitProject`, `evaluateCorners`, `lockCoordinates`, `unlockCoordinates`, `previewRing` |
| `lib/geo-import.js` | NEW | Plans and writes an import; shared by the script and the admin route |
| `lib/site-geo.js` | NEW | Per-audience loaders: public, member and staff |
| `lib/owner-detail.js` | NEW | Validates and parses member-entered details; the lock state |
| `lib/provision.js` | REPLACES | Adds `GEOSPATIAL_DDL` with `ensureGeospatialTables`, and `PLOT_OWNER_DETAIL_DDL` with `ensurePlotOwnerDetailTable` |
| `prisma/schema.geospatial.prisma` | ADDITIONS | Model blocks and relation fields to paste into `prisma/schema.prisma` (instructions at the top of the file) |
| `prisma/import-geometry.mjs` | NEW | Local import with the `demo-seed` guard; dry run by default, `--write` commits |
| `app/api/plots/route.js` | REPLACES | Includes geometry and owner-detail state; A7 narrowing |
| `app/api/plots/[id]/route.js` | REPLACES | POPIA projection on GET; PUT and DELETE unchanged |
| `app/api/plots/[id]/coordinates/route.js` | NEW | Check, lock (re-fit) and undo |
| `app/api/plots/[id]/owner-details/route.js` | NEW | Staff view, unlock, lock and edit |
| `app/api/geo/route.js` | NEW | Boundary, features and last fit for the staff map |
| `app/api/geo/import/route.js` | NEW | Admin GeoJSON import |
| `app/api/public/site-map/route.js` | NEW | Public availability map |
| `app/api/portal/site/route.js` | NEW | Member's own erf plus neighbour shapes |
| `app/api/portal/plot-details/route.js` | NEW | Member saves, then submits (locks) |
| `components/PlotMap.jsx` | REPLACES | Legacy plan-pixel map unchanged until geometry exists; then a true-scale map with `<path>` shapes and a "not yet mapped" strip for erven without geometry (same SVG); `mode="PUBLIC"`; a "show only geometry checked on the ground" toggle |
| `components/geo/SiteModel3D.jsx` | NEW | three.js scene with extruded plots, neighbour blocks, house massing and pending outlines; loaded with `next/dynamic({ ssr: false })` only |
| `components/ws/PlotGeoPanel.jsx` | NEW | In the plot window: shape quality, owner details, the corner editor and checks, lock/unlock |
| `components/ws/GeoImportModal.jsx` | NEW | Import with a dry-run report |
| `app/workstation/(app)/plots/page.jsx` | REPLACES | 3D view, surveyed-only toggle, Import map, the geo panel |
| `app/(site)/site-plan/page.jsx` | NEW | Public site plan page |
| `components/site/PublicSitePlan.jsx` | NEW | Public map; clicking an available erf opens `InterestForm` with that plot |
| `app/portal/(shell)/site/page.jsx` | NEW | "My Site in 3D" |
| `components/portal/MySiteView.jsx` | NEW | Member's 3D view, info panel and the one-time details form with "Use my location" |
| `components/portal/PortalShell.jsx` | REPLACES | One NAV line added: "My Site in 3D" |
| `components/site/Navbar.jsx` | REPLACES | One line: a "Site Plan" link to `/site-plan` |
| `package.json` | REPLACES | Adds `three` |

**Data** (in `data/`):

| File | Contents |
|---|---|
| `river-edge-erven.geojson` | 221 erf polygons, EPSG:4326, `geomSource: DERIVED` |
| `river-edge-features.geojson` | Boundary (27.59 ha as fitted), 2 dams, 6 roads with widths, 3 open spaces, 2 pencil-shaded areas |
| `plot-number-reconciliation.csv` | Every number, with an action for each |

---

## 4. Dependency

**`three` ^0.160.0** (MIT). It is used only by `components/geo/SiteModel3D.jsx`, through `next/dynamic({ ssr: false })`.

- **Bundle cost:** the build emits it as a separate on-demand chunk of **506 KB minified, 125 KB gzipped** (tree-shaken).
- **First-load cost:** `/workstation/plots` first-load JS is 127 kB and `/portal/site` is 114 kB. three.js loads only when the 3D view opens.
- **Why not deck.gl or MapLibre:** both would add a dependency of similar size, plus a tile source with attribution or rate-limit terms. Neither is needed for extruded footprints on a 30 ha site.

No other dependency was added. `proj4` and `@turf/turf` are not needed: the maths in `lib/geo.js` is adequate at this scale and is stated as such in the file.

---

## 5. Provisioning impact

- **New cached DDL in `lib/provision.js`:**
  - `ensureGeospatialTables()`: `PlotGeometry`, `FarmBoundary`, `PlanFeature`, `GeoFit`, all with inline FKs and `IF NOT EXISTS`.
  - `ensurePlotOwnerDetailTable()`: `PlotOwnerDetail`.
- **Awaited in:** `GET /api/plots`, `GET /api/plots/[id]`, every new route (through `lib/site-geo.js` and `lib/geo-fit.js`), and the import script.
- **Not added to the eager kick-off in `lib/prisma.js`:** no existing model gains a column, so no existing query depends on these tables.
- **Order:** relation fields are added to `Project`, `Plot`, `Member` and `User`, which adds no columns to them. FK order is safe: `Project`, `Plot`, `Member` and `User` already exist.

---

## 6. Data reconciliation: do this before the first import

Reconciling the 216 erven in the database with the 221 shapes on the updated plan:

| Action | Count | Erven | How |
|---|---|---|---|
| MATCH | 209 | (see CSV) | Nothing to do |
| RENAME | 2 | DB **185 → 183**, DB **47A → 97A** | Digit misreadings on the old plan; same position. Workstation › Plots › Edit (audited; the existing clash check applies). |
| ADD_TO_DB | 7 | **1B, 269, 277, 279, 284, 294, 295** | Workstation › Plots › + Add Plot, with price and status from the Trust. The importer never creates plots. |
| NOT_ON_UPDATED_PLAN | 5 | DB **79, 167, 187, 188, 191** | Not on the updated plan. Before archiving, check whether a member holds any of them or a payment refers to them. |
| Unnumbered shapes | 3 | n/a | Imported as `PlanFeature UNNUMBERED_ERF` for staff only, until the Trust numbers them |

Grouped pairs on the updated plan (**186 + 186A**, **203 + 203A**) stay as two erven in the database, each with its own shape. They are shown together, with the dividing line kept.

**Areas.** Fitted to the ground and the roads, the "standard 25 × 32 m" erven come out at a median of **697 m²** (range 459–1,042 m²) instead of 800 m². So the importer's 5% area warning fires for 183 erven.

- **This is a real finding, not a bug.** `sizeSqm` (the sold figure) is left alone. `areaSqmMapped` is shown beside it, labelled "as mapped".
- **Only the surveyor's diagram can settle it.** `areaSqmSurveyed` is reserved for that.

**Uncertain readings.** 17 of the 20 uncertain readings on the old plan are now confirmed by position on the updated plan. The remaining three, **191, 47A and 187**, are covered by the rename and not-on-plan rows above.

---

## 7. Rollout order

1. **Merge and build.** Merge the schema additions, `npm install`, then `NEXT_DIST_DIR=.next-prod npm run build`.
2. **Deploy.** Tables are created on first use.
3. **Fix numbering in the Workstation (§6).** Rename 2, add 7, and decide on the 5.
4. **Import the map.**
   - Workstation › Plots › **Import map**: choose both GeoJSON files, then **Check the files**.
   - Expect 218 matched (209 + 2 renamed + 7 added), 0 in the file but not in the database, and 5 in the database but not in the file.
   - Then **Import** (password confirmation).
5. **Lock plot 24's corners.**
   - The readings captured on 3 Dec 2026 have **2 per corner**, so they do not meet the standard yet.
   - Either take a third reading per corner, or lock with an override reason.
   - The map then shifts about 3.5 m to match.
6. **Tell members.** Announce "My Site in 3D" to members. The public "Site Plan" link is already in `components/site/Navbar.jsx` (REPLACES, one line).

---

## 8. Documentation and content impact

- **`README.md`:**
  - the new tables, routes and the `three` dependency;
  - the access model in §1;
  - the re-fit rule in §2.2.
- **`docs/user-guide.md`:**
  - staff: Import map, Check corners, Lock corners, Undo lock, unlocking a member's details;
  - members: My Site in 3D, Use my location, Submit and lock.
- **`docs/training.md`:** field staff on taking three readings per corner, and when to use an override.
- **Rezoning now approved.** These need the approval date and BCMM reference before they are rewritten:
  - `app/(site)/status/page.jsx` (lines 36–85 describe the application and the earlier procedural rejection)
  - `app/(site)/plots/[id]/page.jsx:76` ("Application for Rezoning…")
  - `app/(site)/projects/[slug]/page.jsx:21` ("As rezoning is finalised…")
  - `app/(site)/trust-info/page.jsx:102`
  - the `Project.timeline` JSON for River Edge (Workstation › Projects), the "Rezoning Application" step
  - `lib/chat-context.js` / `ai-context.txt` (chatbot grounding), and the "What's the rezoning status?" prompt in `components/site/ChatBot.jsx`
  - `00-READ-ME-FIRST.md` rules 13 and 14

---

## 9. What was not verified, and what breaks if it is wrong

- **No database was reachable.** Prisma's engine binaries could not be downloaded in the build sandbox, so the routes were never run against Postgres.
  - The schema was validated with `prisma validate`, the client generated with `--no-engine`, and the app built cleanly.
  - The import planner, GPS checks, corner pairing and all three fits were run in Node against the real GeoJSON and plot 24's real readings.
  - **If a DDL statement is wrong,** the first request to a geo route returns 500 and the cached promise retries. No existing route is affected, because none awaits the new DDL.
- **Prisma relation names.** `PlotOwnerDetail` has two relations to `User` (`"PlotDetailUnlock"`, `"PlotCoordsLock"`) and they validated. If the live `User` model has moved on, re-add the three relation fields by hand.
- **Pointer capture on the map.** `components/PlotMap.jsx` keeps the original pattern (container pointer capture, click on child). That worked in the old map and was not tested on touch devices. The drag-vs-click flag is now cleared one tick after `pointerup`, which fixes an old case where the click that ended a drag still selected an erf.
- **3D performance.** It renders smoothly on a desktop. Phones in sunlight on mobile data were not tested, and shadows can be turned off in `SiteModel3D.jsx` if needed.
- **Accuracy of the derived geometry.** It is a satellite fit of the updated plan. Expect errors of a few metres to about 10 m until plots are GPS-locked, and it remains indicative until the SG diagram is imported as `SURVEYED`. Every screen says so.
- **`InterestForm` shows "promotional price until 30 Nov 2026"** next to the plot. That text predates this pack and is now out of date.
- **The build used a font stub.** For the sandbox build only, `app/layout.jsx`'s Google font import was stubbed out because the sandbox cannot reach Google Fonts. That file is **not** part of this pack and needs no change.
