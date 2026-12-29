# data-analysed

> **[Clusterflick](https://clusterflick.com)** is the most complete guide to
> film in London: every listing from 500+ venues, from multiplexes to pub back
> rooms, in one search. Free and open source.
>
> This repository holds the analysis scripts that find new venues, check the
> listings against other sources and track how reliably the pipeline runs. See
> the [Clusterflick organisation](https://github.com/clusterflick) for how the
> pieces fit together.

This repository contains scripts for analyzing and validating cinema data for
the Clusterflick project. These scripts help discover new venues, validate
cinema IDs, and check coordinate accuracy.

## Setup

Install dependencies:

```bash
npm install
```

This will install the `scripts` package from GitHub along with other required
dependencies.

## Environment Variables

Some scripts require environment variables. Copy the example file and fill in
your values:

```bash
cp .env.example .env
```

Then edit `.env` with your API keys:

```env
MAPS_API_KEY=your_google_maps_api_key
```

## Available Scripts

### ID Validation Scripts

These scripts check that cinema IDs in the database match the IDs used by cinema
chain websites.

```bash
npm run check:cineworld-ids      # Validate Cineworld cinema IDs
npm run check:curzon-ids         # Validate Curzon cinema IDs
npm run check:everyman-ids       # Validate Everyman cinema IDs
npm run check:myvue-ids          # Validate MyVue cinema IDs
npm run check:odeon-ids          # Validate Odeon cinema IDs
npm run check:omniplex-ids       # Validate Omniplex cinema IDs
npm run check:picturehouse-ids   # Validate Picturehouse cinema IDs
```

### Coordinate Validation

```bash
npm run check:coordinates        # Validate cinema coordinates using Google Maps API
```

Requires `MAPS_API_KEY` environment variable.

### Venue Discovery Scripts

These scripts discover new venues from event platforms that may need to be added
to the cinema database.

```bash
npm run discover:designmynight   # Discover venues from DesignMyNight
npm run discover:dice            # Discover venues from Dice.fm
npm run discover:eventbrite      # Discover venues from Eventbrite
npm run discover:outsavvy        # Discover venues from Outsavvy
npm run discover:ticketsource    # Discover venues from TicketSource
npm run discover:tzkrti          # Discover venues from Tzkrti
```

### Venue Name Mismatches

Venue matching needs both the name and the location to agree, so a venue we
already know about is dropped whenever a platform lists it under a name we don't
hold. This script runs every source's venue discovery and reports the venues
that were rejected on name alone — they sit at a known cinema, but none of that
cinema's names match:

```bash
npm run find:venue-name-mismatches                    # All sources
npm run find:venue-name-mismatches -- eventbrite.co.uk  # One source
```

Each result is labelled with the fix it points at: `🔤` where the two names
overlap once normalised (a trailing screen number, a parenthetical, a borough
suffix), which `scripts/common/normalize-venue-name.js` could absorb, and `➕`
where the names are unrelated and the venue needs an entry in the cinema's
`alternativeNames`.

Options:

- `--max-distance=<km>` — how close a venue must be to count as the same place
  (default `0.05`). The matcher itself allows `0.35`, but that only holds up
  once a name has agreed: reversed, it puts every central London venue next to a
  dozen cinemas.
- `--include-postcode-area` — also report venues sharing only an outward code
  (`E11`) with a cinema. A district is not a building, so these need checking by
  hand.

Reads `retrieved-data/`, which is populated by
`./scripts/get-latest-retrieved-data.sh`.

### Cinema Discovery Scripts

These scripts find potential new cinemas from external data sources.

```bash
npm run find:openstreetmap           # Find cinemas from OpenStreetMap data
npm run find:mycommunitycinema       # Find cinemas from MyCommunity Cinema
npm run find:independentcinemaoffice # Find cinemas from Independent Cinema Office
npm run find:pearl-and-dean          # Find cinemas from Pearl & Dean
npm run find:seeingfurther           # Find cinemas and sources from Seeing Further
```

#### Seeing Further

[Seeing Further](https://seeingfurther.substack.com) is a weekly newsletter of
self-organised film screenings in London. Its listings are one-line entries of
`<linked title> / Venue Name (Area) / date / price`, so each one gives both a
venue name to check against our cinemas and a booking link whose host says
whether we have any route to that screening's data.

```bash
npm run find:seeingfurther           # Every post in the archive
npm run find:seeingfurther -- 4      # Just the four most recent posts
```

Posts are read through Substack's archive API and cached for the day. The report
has five sections, each answering a different question:

- **Sources we have no route to** — link hosts that match neither a cinema nor a
  source. A host fronting several venues, or handing each one its own subdomain,
  is a ticketing platform worth adding as a source; a host fronting one venue is
  that venue running its own site. Listed whether or not we hold the venue,
  because a venue we scrape can still sell a one-off hire somewhere we don't
  look. Two rules keep this section honest in both directions: a platform
  selling under a second TLD is the same platform (`eventbrite.com` is matched
  by our `eventbrite.co.uk` source), while a host we hold for one venue does not
  cover a listing naming a different one — Sands Films books through
  `eventive.org` and three venues we hold list nothing but an Instagram page, so
  neither host means we sweep it.
- **Organisers missing from a source's list** — `tickettailor.com`, `ti.to` and
  `thecliq.app` are not swept; each source retrieves a hand-maintained list of
  organiser pages. A link to an organiser that isn't on the list otherwise looks
  identical to a platform we already cover, so these are pulled out separately:
  each one is a slug to add to that source's `retrieve.js`. The lists are read
  out of the source files at runtime rather than copied here, so this cannot
  drift away from them.
- **Venues we don't know** — venue names that don't match any cinema we hold,
  annotated with whether a source we scrape could still reach them.
- **Venues we probably hold under another name** — the newsletter is written by
  hand and gives no coordinates, so a venue is often spelled the way people say
  it ("Picturehouse Hackney", "Finch Cafe") rather than as any of our names. A
  name counts when a part of it before a comma is one of our names, or when
  every word of the shorter of the two names, at least two of them, is in the
  other, and only when it fits a single cinema. Each is a guess until the
  spelling is added to that cinema's `alternativeNames`, so they are kept out
  of both the venues we know and the ones we don't.
- **Venues we already know** — what matched, as a coverage check.

Names that will never be a venue we hold — Canal Film Club's towpath, for
instance — can be added to `reviewedVenues` in the script so each run shows only
what is still outstanding.

### Map Generation

```bash
npm run generate:map             # Generate a KML map file of all cinemas
```

### Release Comparison

```bash
npm run compare:releases -- <current-dir> <previous-dir> <current-tag> <previous-tag>
```

Compares two transformed data releases to identify changes between pipeline
runs.

### Accessible Screenings Comparison

Compares our transformed accessibility data against
[Accessible Screenings UK](https://accessiblescreeningsuk.co.uk/) (UKCA) to
identify gaps in our accessibility tagging.

```bash
npm run download:accessible-screenings   # Fetch UKCA data (extracts JWT tokens from their website)
npm run compare:accessible-screenings -- <ukca-data-path> <transformed-data-dir>
```

The comparison:

1. **Matches venues** by coordinates (within 250m) then name similarity, using a
   greedy best-match algorithm.
2. **Matches performances** in three tiers: normalised booking URL, then
   performance ID extracted from URL query parameters (e.g. `id`, `perfcode`,
   `showtimeId`), then falls back to title similarity (Jaccard ≥ 0.3) + time
   (within 15 minutes). The time fallback is guarded so that two performances
   with different explicit IDs are never cross-matched.
3. **Compares accessibility tags** on matched performances, mapping UKCA tags
   (`AudioDescription`, `AutismFriendly`, `DementiaFriendly`, `Subtitled`,
   `ClosedCaption`, `OpenCaption`) to our fields (`audioDescription`, `relaxed`,
   `subtitled`, `hardOfHearing`, `babyFriendly`).
4. **Reports** mismatches, UKCA-only performances with accessibility tags, and
   venues with no gaps. Outputs a JSON log to `output/`.

#### UKCA data quality carve-outs

UKCA's data has some known inaccuracies that would otherwise produce false
positives. The comparison rolls these up as informational notes rather than real
mismatches:

- **Cineworld screen-level audio description**: UKCA propagates
  `AUDIO_DESCRIPTION` from screen capabilities to all showtimes on that screen,
  even when AD isn't active for a specific showing. Performances where the only
  mismatch is missing `audioDescription` and the screen is listed as AD-capable
  in UKCA's own theater data are treated as info.
- **Cineworld stale listings**: UKCA-only accessible performances for Cineworld
  are looked up in the venue's live schedule to check if the session still
  exists. Stale listings (removed from Cineworld but still in UKCA) are filtered
  out and reported as info.
- **Vue 10am baby-friendly vs autism-friendly**: Vue's 10am "Mini Mornings"
  screenings are baby-friendly. UKCA categorises these as `AutismFriendly`
  (mapping to `relaxed`). The comparison detects Vue 10am showings where the
  only relevant mismatch is `AutismFriendly → relaxed` and rolls them up as
  info.
- **ActOne subtitled vs captioned**: UKCA tags the performances ActOne marks
  `SB` (subtitled) as `ClosedCaption`, and gives the ones it marks `CC`
  (captions) no caption tag. We read ActOne's own codes, so a missing
  `hardOfHearing` on a performance we have as `subtitled` is rolled up as info.
- **Extra tags we have that UKCA lacks**: Where our data has accessibility flags
  that UKCA doesn't track (e.g. `babyFriendly`), these are separated from real
  mismatches since they represent us being more detailed, not a gap.

#### Automation

The comparison runs automatically after each transform via
`.github/workflows/compare-accessible-screenings.yml`, triggered by
`repository_dispatch` (`compare_releases`) or manually via `workflow_dispatch`.
The JSON report is uploaded as a GitHub Actions artifact (retained 14 days).

### CinemaGuide Screenings Comparison

Compares our transformed screening data against
[CinemaGuide](https://cinemaguide.co.uk/) to identify differences in coverage
and screentimes.

```bash
npm run download:cinemaguide-screenings
npm run compare:cinemaguide-screenings -- cinemaguide-data/cinemaguide-data.json transformed-data/current/
```

The download fetches all London venues from the CinemaGuide API and saves the
result to `cinemaguide-data/cinemaguide-data.json`.

The comparison:

1. **Matches venues** using URL overlap as the primary signal, falling back to
   name similarity (threshold: 0.8) for venues without bookable links. For
   chains where URL formats differ between CinemaGuide and our data, a
   venue-level key is extracted from the URL instead of comparing full URLs:
   - **Picturehouse**: site code from `/movie-details/{code}/` or
     `/showtimes/{code}-`
   - **Vue**: venue ID from `/book-tickets/summary/{id}/` (CinemaGuide's URLs
     also have a spurious double-slash which is normalised out)
   - One hard-coded alias handles "Electric Cinema Notting Hill" →
     `electriccinema.co.uk-portobello`, where CinemaGuide uses the neighbourhood
     name and we use the street name.
2. **Matches screenings** in eight tiers (each only runs on unmatched entries):
   1. Normalised booking URL exact match
   2. Vue showing ID, whatever the time — Vue only. Vue retimes showings and
      keeps their IDs, and CinemaGuide can hold on to the old time for days. The
      report counts these as "Matched, CG time differs"
   3. Performance ID extracted from URL query parameters (`id`, `perfcode`,
      `showtimeId`, `eid`)
   4. Normalised showing URL + time within 15 minutes (for venues like Barbican
      where CinemaGuide links to the event page rather than a booking system)
   5. Normalised showing URL + BST-adjusted time within 15 minutes — Barbican
      only (see carve-outs below)
   6. Our showing URL beneath CinemaGuide's link + time within 15 minutes —
      Close-Up only, where CinemaGuide lists a season under the season's page as
      well as listing each of its films, and we list only the films
   7. URL slug tokens vs title tokens, Jaccard ≥ 0.5 + time within 15 minutes
      (for venues like BFI where CinemaGuide uses clean slug URLs whose words
      match our title words reordered)
   8. Title similarity, Jaccard ≥ 0.3 + time within 15 minutes (last resort;
      prevented from cross-matching entries with conflicting explicit perf IDs)
3. **Reports** per-venue differences: screenings in CinemaGuide only (possible
   gaps in our data) and screenings in our data only (events CinemaGuide doesn't
   cover, not treated as failures).

In the workflow it fails only on a screening that was also missing the last time
it ran against an earlier release. CinemaGuide is downloaded hours after our own
retrieve, so a screening a venue has just added looks missing until our next
one. Each run uploads what it found missing as the `cinemaguide-missing`
artifact, which `scripts/fetch-previous-missing.sh` reads back for the next.
Screenings missing for the first time are still listed, marked "first seen this
run". Run locally without that file, every missing screening counts.

Each matched venue in the output shows the match method (`url overlap: X%`,
`name-only`, or `hard-coded alias`) so low-confidence matches can be spotted at
a glance.

#### CinemaGuide data quality carve-outs

CinemaGuide's data has some known inaccuracies and structural quirks that would
otherwise produce false positives:

- **Known mismatches — sports and live events**: We deliberately exclude sports
  screenings (e.g. football, rugby, Grand Prix) and FANPARK events. When
  CinemaGuide lists these, they appear as "Expected gaps" in the report rather
  than real failures. Patterns matched: cup/league screenings, Union Jack
  Classic, Super Bowl, Six Nations, AFCON, Grand Prix, FANPARK.
- **Garden Cinema parser artifacts**: CinemaGuide's parser sometimes fails to
  read the date for Garden Cinema screenings and defaults to January 1st while
  keeping the time. Any CG-only Garden Cinema entry dated January 1st is treated
  as a parser artifact and folded into "Expected gaps".
- **CinemaGuide duplicate entries**: CinemaGuide sometimes lists the same
  TicketSource event under multiple venue slugs — once under the programme title
  and once under the individual film title. Entries with identical `link` +
  `time` per venue are deduplicated before matching.
- **Stale listing verification**: For certain venues, CG-only screenings are
  verified against the venue's own API to check whether they've been removed.
  Stale listings (removed from the venue but still in CG) are reported as
  informational rather than failures. Verification is capped at 25 per venue; if
  exceeded, none of the venue's entries are checked and they're labelled "too
  many to check". One that can't be checked because the site is down or refuses
  us is labelled "couldn't check". Both still count as missing, so a skipped or
  blocked check can't hide a real gap.
  - **Cineworld**: looked up by session ID in the venue's live schedule
    (`cineworld.co.uk/api/gatsby-source-boxofficeapi/schedule`, the one the
    retrieve reads), through Camoufox when a plain request is refused
  - **The Lexi**: looked up by performance ID in the programme on its home page
  - **The Nickel**: verified via `thenickel.co.uk/api/screenings/{id}`
  - **Vue**: verified via
    `myvue.com/api/microservice/showings/cinemas/{id}/showings/{showingId}`
    using Playwright (to avoid 401s from direct fetch calls)
  - **Everyman**: verified via
    `purchase.everymancinema.com/api/launch/ticketing/{uuid}` using Playwright
    (session cookies required; 200 = valid, 500 = stale). CG occasionally
    appends `&x-wwm-soldout=1` to the UUID with no leading `?`; this is stripped
    before matching and verification.
  - **Picturehouses**: CG links are film-level
    (`/movie-details/{cinemaId}/{filmCode}/`), so verification POSTs to
    `picturehouses.com/api/scheduled-movies-ajax` with `cinema_id` to retrieve
    all scheduled films at the venue, then checks whether the film is still
    listed and whether any of its showtimes match the CG entry's time (within 5
    minutes, parsed as Europe/London local time).
  - **Curzon**: verified via
    `vwc.curzon.com/WSVistaWebClient/ocapi/v1/showtimes/{id}` using Playwright
    (404 = stale).
  - **Odeon**: verified via
    `vwc.odeon.co.uk/WSVistaWebClient/ocapi/v1/showtimes/{id}` using Playwright
    (404 = stale), three at a time and retried when the call fails.
- **Barbican BST time offset**: Barbican's website has incorrect `datetime`
  attributes during British Summer Time — they write the local time as if it
  were UTC (e.g. `18:30:00Z` for an event that is actually 18:30 BST = 17:30
  UTC). CinemaGuide trusts this attribute; our pipeline reads the display text
  and stores the correct UTC time. For Barbican events during BST, CG times are
  therefore 1 hour ahead of ours. The comparison accounts for this by adding a
  dedicated matching tier that shifts CG's time back by 1 hour for BST-period
  Barbican events before checking URL + time.

### Showtimes API Comparison

Compares a week of our listings with the
[Showtimes API](https://showtimes-api.com/uk/archive?country=gb) archive, for
the things the two comparisons above don't look at: format tags, sold-out
showings and cinemas we don't have.

```bash
npm run download:showtimes-api   # the last seven days, or up to a given date:
npm run download:showtimes-api -- 2026-12-20
npm run compare:showtimes-api
```

The archive is one file a day of showings that have already started, written the
morning after. Each day is compared with the first release we published on it,
found through our own [release log](#release-log), and only on showings that
started after that release. Everything it reads is public, so it needs no token.

The comparison:

1. **Matches venues** by location (within 300m) and then by which of ours shares
   the most showings, so it doesn't depend on names. Only venues whose
   `programming` is `cinema` are considered.
2. **Matches showings** on start time and TMDB id.
3. **Reports**, and fails on:
   - **Cinemas we don't have**: a London cinema sharing no showing with any
     cinema of ours nearby.
   - **Formats we never agree on**: a film at a venue where at least three
     showings disagree about a format and none agree. This is what a tag read
     from the wrong place looks like - in December 2026 one line of a film's
     blurb had "Dune: Part Three" tagged 70mm at every Picturehouse.
   - **Venues we never show as sold out**: at least three showings they had seen
     sold out before we published, and none of ours marked so all week.
4. **Lists showings they had and we didn't**, for context only. CinemaGuide
   covers missing showings, and before they've happened.

A single disagreement never fails it, because the two sources visit a venue at
different times. A format we have right and the archive never carries goes in
`KNOWN_GAPS` in `scripts/compare-showtimes-api.js`, with the reason.

The `Compare Showtimes API` workflow runs it every Monday and keeps the JSON
report as an artifact for 14 days. The archive is licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/): credit Showtimes API
and link to showtimes-api.com if anything made with it is published.

### LLM Usage Log

```bash
npm run llm-usage:find-run       # Resolve the transform run to collect
npm run llm-usage:append-log -- <report-file> <log-file>
npm run llm-usage:find-uncollected  # Runs with a usable report but no row
```

Turns the LLM usage report that `data-transformed` builds at the end of each
transform run into a series. The report is uploaded there as a workflow
artifact, which expires inside a fortnight and can only be read one run at a
time; `data-transformed` dispatches each run's id here as its report job
finishes, and the `LLM Usage Log` workflow appends that run's row to
`llm-usage-log.jsonl`, published on this repository's `llm-usage-YYYYMM`
release.

One row per transform run, not per day - the pipeline is dispatched by each
`data-retrieved` release and goes two to four times a day, so a day's figures
are the sum of its rows. A row carries the run's call count, cache hit rate,
tokens, estimated cost and per-call-site breakdown. The per-venue breakdown is
not kept: it stays in the run's own artifact, which is where to look once the
log says which run is worth looking at, and for as long as it lasts.

A transform run where a group failed still reports the venues that finished
before it, and its row carries `failedGroups` naming the groups that didn't - a
partial run, not a cheap one. The badge goes orange on a day with one.

Rows are keyed by run id, so re-collecting a run rewrites its row rather than
adding a second one. The `LLM Usage Sweep` workflow backs up the dispatch: every
three hours it looks for transform runs that still have a usable report but no
row in their month's log, and dispatches `LLM Usage Log` to backfill the oldest.
A run can also be collected by hand by running `LLM Usage Log` with its `run-id`
input, or with none to take the newest run that still has a usable report.

### Release Log

```bash
GH_TOKEN=<token> node scripts/find-dataset-releases.js <pending-dir>
node scripts/append-release-log.js <rows-file> <log-file>
```

A record of every release of the two datasets clusterflick.com publishes for
reuse, `data-transformed` and `data-calendar`: one row per release,
`{ dataset, repository, tag, publishedAt }`, in `release-log.jsonl` on this
repository's `release-log-YYYYMM` release (the London month it was published
in). clusterflick.com reads every month's log at build time for its data status
page.

`data-transformed` and `data-calendar` dispatch the `Release Log` workflow as
they publish. The dispatch carries nothing: each run lists both repositories' 30
most recent releases and adds any the log doesn't have, so a lost dispatch or a
failed run is caught up by the next release. Rows are keyed by repository and
tag; a logged release whose publish time has since changed fails the run rather
than being rewritten. Running the workflow by hand with `backfill` lists every
release instead - how the log was first filled.

### Film 404 Log

```bash
npm ci --prefix scripts/movie-404
node scripts/movie-404/append-movie-404-log.mjs <current-map> <previous-map> <log-file>
```

Every film URL a deploy of clusterflick.com left behind, and what the
[movie-redirects](https://github.com/clusterflick/movie-redirects) Worker now
does with it. Each deploy publishes `/movie-urls.json`, every film page it
built; the `Film 404 Log` workflow compares it with the last one it saw (kept
as `movie-urls.json` on the `movie-404-baseline` release) and appends one row
per deploy to `movie-404-log.jsonl` on this repository's `movie-404-log-YYYYMM`
release. The comparison is `findLostUrls` from `@clusterflick/catalogue`, the
module the Worker runs, so a row says what the Worker will actually do.

A map is identified by a hash of its content, and a row by the pair of maps it
compared, so a deploy whose films didn't change adds nothing and a re-run
rewrites its row. Not by the map's `generatedAt`: that is when the retrieved
data was published, which a re-run transform of the same retrieve shares.
`deployedAt` is when the comparison ran, minutes after the deploy.

Each row holds counts by `kind` (why the URL went: `retitled`, `listing`,
`pruned`, `lost`) and by outcome (`301 id`, `302 fuzzy-slug`, `404 no-match`,
…), and every URL with its decision. A URL worth a look carries a `review`
reason: a showing film that left without a departed page (`lost`, which should
never happen), a redirect made by title rather than by id, or several showing
films matching. A finished unmatched listing with nowhere to go is the usual
row and isn't flagged. manage.clusterflick.com shows the log.

clusterflick.com dispatches the workflow once a deploy is verified live. The
dispatch carries nothing: a lost dispatch or a failed run leaves the baseline
where it was, and the next run compares across both deploys. The script lives
in its own directory with its own lockfile, so the workflow installs only the
catalogue package.

### Bandwidth Log

```bash
npm run bandwidth:read-router                      # Read the router's counters (home network only)
ROW='<json>' npm run bandwidth:append-log -- <log-file>
npm run bandwidth:import-smarty -- [--dry-run] <history.json>...
```

Tracks how much data the self-hosted runners use on the 5G router they share.
The `Bandwidth Log` workflow is dispatched hourly by an external cron: a job on
a self-hosted runner logs in to the router and reads its running total for the
month, and a hosted job appends that reading to `bandwidth-log.jsonl` on this
repository's `bandwidth-YYYYMM` release. The router credentials are secrets on
the `router-read` environment, released only to runs from `main`.

The log holds totals, not usage: one row per reading, with the bytes down and up
so far in the router's month. A day's usage is the difference between readings,
worked out by manage.clusterflick.com, which also handles the counter resetting
at the start of the router's month or on a restart. A late or missed reading
costs an hour's resolution, not the day.

The days before the first reading come from Smarty's own usage history, imported
by hand with `bandwidth:import-smarty` from pages of
`https://smarty.co.uk/api/v2/history/data` saved with a logged-in token (which
lasts a week, so this can't run unattended). The merged history is
`smarty-usage.json` on the `bandwidth-smarty` release; importing a day again
replaces it.

### Data Reusers

```bash
SEARCH_TOKEN=<personal token> npm run find:data-reusers   # Report only
```

Looks for public GitHub repositories that build on Clusterflick, by searching
code for the addresses reusers put in it: the `data-transformed`,
`data-combined`, `data-matched` and `data-calendar` releases,
`clusterflick.com/datasets`, and `clusterflick/scripts`. The `Find Data Reusers`
workflow runs it every Monday and opens an issue on this repository for each new
one.

A repository is new when it is neither in `data/known-data-reusers.json`, the
ones found by hand before this existed, nor the subject of an issue here, open
or closed. Closing the issue is how a find is acknowledged; the list doesn't
need updating.

It only sees public GitHub code on a repository's default branch. Sites with
closed code, or that read `clusterflick.com/datasets/` without committing the
address, never show up here.

## Data Files

The `data/` directory contains reference data files:

- `London_GLA_Boundary.geojson` - GeoJSON boundary of Greater London
- `openstreetmap.json` - Cinema data exported from OpenStreetMap
- `mycommunitycinema.json` - Cinema data from MyCommunity Cinema
- `independentcinemaoffice.json` - Cinema data from Independent Cinema Office
- `known-data-reusers.json` - Repositories found building on Clusterflick before
  the `Find Data Reusers` workflow, so it reports them as known

## Dependencies

This project uses the [`scripts`](https://github.com/clusterflick/scripts)
package as a dependency. The scripts package provides:

- `scripts/common/utils` - Utility functions (readJSON, fetchText, fetchJson,
  etc.)
- `scripts/common/geo-utils` - Geographic utilities (isInLondon)
- `scripts/common/cache` - Caching utilities (dailyCache)
- `scripts/common/distance-in-km-between-coordinates` - Geo calculations
- `scripts/common/source-utils` - Source matching utilities
- `scripts/cinemas` - Cinema data access (getAllCinemaNames,
  getCinemaAttributes, etc.)
- `scripts/sources` - Event source access (getSourceDiscoverVenues, etc.)

## Licence

The code in this repository is licensed under the [MIT licence](LICENSE).

The releases are **not licensed at all**. They are internal telemetry:
`health-log.jsonl`, one row per venue per hourly cycle behind the status panel
on clusterflick.com and the venue health badge, and `llm-usage-log.jsonl`, one
row per transform run behind the LLM usage badge, `release-log.jsonl`, one row
per dataset release behind the data status page on clusterflick.com, the
bandwidth log and its Smarty seed, and the film 404 log and its baseline. No
rights are granted over any of them, and their row shapes change without
notice.

For data you can use, see the
[data licence](https://clusterflick.com/data-licence). The exact terms for this
repository are in [LICENSE-DATA](LICENSE-DATA).
