// Compares a week of our listings with the Showtimes API archive, downloaded by
// download-showtimes-api.js.
//
// Usage: node scripts/compare-showtimes-api.js [data-dir]
//
// It is after the things the CinemaGuide and Accessible Screenings comparisons
// don't look at: format tags, sold-out showings and cinemas we don't have.
// Missing showings are counted for context, but don't fail the run - CinemaGuide
// covers those, and covers them before they've happened.
//
// It fails only on a cinema we don't have or a disagreement that holds across a
// week, never on a single showing. See the README for each rule.

const fs = require("fs");
const path = require("path");
const { fromZonedTime } = require("date-fns-tz");
const distanceInKmBetweenCoordinates = require("scripts/common/distance-in-km-between-coordinates");
const { getAllCinemaNames, getCinemaAttributes } = require("scripts/cinemas");
const { isInLondon } = require("./utils");

// How far apart the two sources can place one cinema. The widest gap seen was
// 210m, for a cinema whose second site we list under the first.
const MAX_VENUE_DISTANCE_KM = 0.3;

// How many showings have to disagree, with none agreeing, to be reported. One or
// two can be a tag changed between their visit and ours.
const MIN_DISAGREEMENTS = 3;

// Their attribute codes for each format we record. A code can be two formats at
// once: "4dx-3d" is both.
const FORMATS = {
  "70mm": {
    codes: ["70mm"],
    ours: ({ source }) => source === "70mm" || source === "imax-70mm",
  },
  "35mm": { codes: ["35mm"], ours: ({ source }) => source === "35mm" },
  IMAX: {
    codes: ["imax", "imax-3d", "imax-laser"],
    ours: ({ presentation, source }) =>
      presentation === "imax" || source === "imax-70mm",
  },
  "4DX": {
    codes: ["4dx", "4dx-3d"],
    ours: ({ presentation }) => presentation === "4dx",
  },
  ScreenX: {
    codes: ["screenx"],
    ours: ({ presentation }) => presentation === "screenx",
  },
  "Dolby Cinema": {
    codes: ["dolby"],
    ours: ({ presentation }) => presentation === "dolby-cinema",
  },
  "3D": {
    codes: ["3d", "4dx-3d", "imax-3d"],
    ours: ({ dimension }) => dimension === "3d",
  },
};

// Formats we've checked and have right, where the archive never carries them.
const KNOWN_GAPS = [
  {
    // The venue labels each of these showings "Dolby Cinema" itself
    venueId: "thecinemainthepowerstation.com",
    format: "Dolby Cinema",
  },
];

const isKnownGap = (venueId, format) =>
  KNOWN_GAPS.some((gap) => gap.venueId === venueId && gap.format === format);

const REQUIRED_COLUMNS = [
  "showtime_id",
  "showing_at",
  "cinema_id",
  "cinema_name",
  "latitude",
  "longitude",
  "film_title",
  "tmdb_id",
  "attribute_codes",
  "sold_out",
  "first_listed_at",
  "last_seen_at",
];

function parseCsv(text) {
  const rows = [];
  let row = [];
  let value = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char !== '"') value += char;
      else if (text[i + 1] === '"') value += text[++i];
      else quoted = false;
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(value);
      value = "";
    } else if (char === "\n") {
      row.push(value.replace(/\r$/, ""));
      rows.push(row);
      row = [];
      value = "";
    } else {
      value += char;
    }
  }
  if (value || row.length > 0) rows.push([...row, value]);

  const [header, ...records] = rows;
  const absent = REQUIRED_COLUMNS.filter((name) => !header.includes(name));
  if (absent.length > 0) {
    throw new Error(`The archive no longer has columns: ${absent.join(", ")}`);
  }
  return records.map((record) =>
    Object.fromEntries(header.map((name, i) => [name, record[i]])),
  );
}

// A showing is identified by when it starts and what it shows. A double bill has
// a row for each film on their side and a list of films on ours, so each film is
// its own key on both.
const getKey = (time, tmdbId) => `${time}|${tmdbId}`;

function addTo(map, key, value) {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(value);
}

function readOurShowings(dataDir, date, venueId) {
  const file = path.join(dataDir, "transformed", date, venueId);
  if (!fs.existsSync(file)) return null;

  const start = fromZonedTime(`${date}T00:00:00`, "Europe/London").getTime();
  const end = fromZonedTime(`${date}T23:59:59`, "Europe/London").getTime();
  const showings = new Map();
  const times = new Set();
  for (const movie of JSON.parse(fs.readFileSync(file, "utf8"))) {
    const films = [movie.themoviedb, ...(movie.themoviedbs || [])]
      .filter(Boolean)
      .map(({ id }) => id);
    for (const performance of movie.performances) {
      if (performance.time < start || performance.time > end) continue;
      times.add(performance.time);
      for (const id of new Set(films)) {
        addTo(showings, getKey(performance.time, id), performance);
      }
    }
  }
  return { showings, times };
}

async function readTheirCinemas(dataDir, days) {
  const cinemas = new Map();
  for (const { date, publishedAt } of days) {
    const csv = fs.readFileSync(
      path.join(dataDir, "archive", `${date}.csv`),
      "utf8",
    );
    for (const row of parseCsv(csv)) {
      if (!cinemas.has(row.cinema_id)) {
        cinemas.set(row.cinema_id, {
          id: row.cinema_id,
          name: row.cinema_name,
          geo: { lat: Number(row.latitude), lon: Number(row.longitude) },
          showings: [],
        });
      }
      const time = new Date(row.showing_at).getTime();
      // Already over when we published, so we may rightly have dropped it
      if (time <= new Date(publishedAt).getTime()) continue;
      cinemas
        .get(row.cinema_id)
        .showings.push({ ...row, date, time, publishedAt });
    }
  }

  const inLondon = [];
  for (const cinema of cinemas.values()) {
    const { lat, lon } = cinema.geo;
    if (!lat || !lon) {
      throw new Error(`No coordinates for ${cinema.name} (${cinema.id})`);
    }
    if (await isInLondon(lat, lon)) inLondon.push(cinema);
  }
  if (inLondon.length === 0) {
    throw new Error("The archive has no London cinemas - its data has changed");
  }
  return inLondon;
}

// The venue near enough to be the same place that shares the most showings with
// theirs. Showings settle what names and distance can't: two cinemas in Crouch
// End are 100m apart, and Leicester Square has five. A cinema sharing none with
// anything nearby is one we don't have, even if it's next door to one we do.
function findVenue(cinema, venues, getOurs) {
  const [best] = venues
    .filter(
      ({ geo }) =>
        distanceInKmBetweenCoordinates(cinema.geo, geo) <=
        MAX_VENUE_DISTANCE_KM,
    )
    .map((venue) => ({
      venue,
      shared: cinema.showings.filter(({ date, time, tmdb_id: tmdbId }) =>
        getOurs(date, venue.id)?.showings.has(getKey(time, tmdbId)),
      ).length,
    }))
    .sort((a, b) => b.shared - a.shared);
  return best && best.shared > 0 ? best.venue : null;
}

function compareVenue({ cinema, venue, getOurs }) {
  const formats = new Map();
  const soldOut = { theirs: 0, ours: 0 };
  const missing = [];
  let matched = 0;

  const theirs = new Map();
  for (const showing of cinema.showings) {
    addTo(theirs, getKey(showing.time, showing.tmdb_id), showing);
  }

  for (const [key, rows] of theirs) {
    const [row] = rows;
    const ours = getOurs(row.date, venue.id);
    if (!ours) continue; // the venue was added after that day's release

    const performances = ours.showings.get(key);
    if (!performances) {
      // Something of ours starting then is nearly always the same showing with
      // its film unmatched, or matched to another film
      if (ours.times.has(row.time)) continue;
      // Only what was listed when we published counts as missing: a showing
      // added later couldn't be there, and one they had stopped seeing by then
      // had probably been withdrawn.
      const publishedAt = new Date(row.publishedAt);
      if (
        new Date(row.first_listed_at) < publishedAt &&
        new Date(row.last_seen_at) >=
          new Date(publishedAt - 24 * 60 * 60 * 1000)
      ) {
        missing.push({ time: row.showing_at, title: row.film_title });
      }
      continue;
    }
    matched += rows.length;

    // The same film starting on two screens at once can't be told apart, and
    // the two are often in different formats
    if (rows.length > 1 || performances.length > 1) continue;
    const [performance] = performances;

    // They visit some venues hours after we publish, and tickets sell in
    // between, so only what had sold out by then is held against us
    if (
      row.sold_out === "true" &&
      new Date(row.last_seen_at) <= new Date(row.publishedAt)
    ) {
      soldOut.theirs += 1;
    }
    if (performance.status.soldOut) soldOut.ours += 1;

    const codes = row.attribute_codes.split(" ");
    for (const [format, { codes: theirCodes, ours: isOurs }] of Object.entries(
      FORMATS,
    )) {
      const tagged = {
        theirs: theirCodes.some((code) => codes.includes(code)),
        ours: isOurs(performance.format),
      };
      if (!tagged.theirs && !tagged.ours) continue;
      const id = `${format}|${row.tmdb_id}`;
      if (!formats.has(id)) {
        formats.set(id, {
          format,
          title: row.film_title,
          both: 0,
          oursOnly: 0,
          theirsOnly: 0,
        });
      }
      const count = formats.get(id);
      if (tagged.theirs && tagged.ours) count.both += 1;
      else if (tagged.ours) count.oursOnly += 1;
      else count.theirsOnly += 1;
    }
  }

  return {
    venueId: venue.id,
    name: venue.name,
    theirName: cinema.name,
    matched,
    missing,
    soldOut,
    soldOutNeverRead: soldOut.theirs >= MIN_DISAGREEMENTS && soldOut.ours === 0,
    formatDisagreements: [...formats.values()].filter(
      ({ format, both, oursOnly, theirsOnly }) =>
        !isKnownGap(venue.id, format) &&
        both === 0 &&
        Math.max(oursOnly, theirsOnly) >= MIN_DISAGREEMENTS,
    ),
  };
}

function formatReport({ days, newCinemas, results }) {
  const lines = [
    `Showtimes API comparison, ${days[0].date} to ${days.at(-1).date}`,
    "",
    `${results.length} cinemas matched, ${results.reduce((n, { matched }) => n + matched, 0)} showings in both`,
    "",
  ];
  const section = (title, items) => {
    lines.push(`${items.length > 0 ? "❌" : "✅"} ${title}: ${items.length}`);
    lines.push(...items.map((item) => `   - ${item}`), "");
  };

  section(
    "Cinemas we don't have",
    newCinemas.map(
      ({ name, geo, showings }) =>
        `${name} (${geo.lat}, ${geo.lon}), ${showings.length} showings`,
    ),
  );
  section(
    "Formats we never agree on",
    results.flatMap(({ venueId, formatDisagreements }) =>
      formatDisagreements.map(({ format, title, oursOnly, theirsOnly }) =>
        [
          `${venueId}: ${title}, ${format}`,
          oursOnly > 0 && `${oursOnly} tagged only by us`,
          theirsOnly > 0 && `${theirsOnly} tagged only by them`,
        ]
          .filter(Boolean)
          .join(", "),
      ),
    ),
  );
  section(
    "Venues we never show as sold out",
    results
      .filter(({ soldOutNeverRead }) => soldOutNeverRead)
      .map(
        ({ venueId, soldOut }) =>
          `${venueId}: ${soldOut.theirs} sold out by their count`,
      ),
  );

  const missing = results.flatMap(({ venueId, missing: items }) =>
    items.map(({ time, title }) => `${venueId}: ${time} ${title}`),
  );
  lines.push(`ℹ️  Showings they had and we didn't: ${missing.length}`);
  lines.push(...missing.map((item) => `   - ${item}`));
  return lines.join("\n");
}

async function main() {
  const dataDir = path.resolve(process.argv[2] || "showtimes-api-data");
  const { days } = JSON.parse(
    fs.readFileSync(path.join(dataDir, "index.json"), "utf8"),
  );
  const venues = getAllCinemaNames()
    .map(getCinemaAttributes)
    .filter(({ programming }) => programming === "cinema");

  const cache = new Map();
  const getOurs = (date, venueId) => {
    const key = `${date}|${venueId}`;
    if (!cache.has(key)) {
      cache.set(key, readOurShowings(dataDir, date, venueId));
    }
    return cache.get(key);
  };

  const newCinemas = [];
  const results = [];
  for (const cinema of await readTheirCinemas(dataDir, days)) {
    if (cinema.showings.length === 0) continue;
    const venue = findVenue(cinema, venues, getOurs);
    if (venue) results.push(compareVenue({ cinema, venue, getOurs }));
    else newCinemas.push(cinema);
  }
  results.sort((a, b) => a.venueId.localeCompare(b.venueId));

  console.log(formatReport({ days, newCinemas, results }));

  const outputDir = path.join(__dirname, "..", "output");
  fs.mkdirSync(outputDir, { recursive: true });
  const outputPath = path.join(outputDir, "showtimes-api-comparison.json");
  fs.writeFileSync(
    outputPath,
    JSON.stringify(
      {
        days,
        newCinemas: newCinemas.map(({ id, name, geo, showings }) => ({
          id,
          name,
          geo,
          showings: showings.length,
        })),
        venues: results,
      },
      null,
      2,
    ),
  );
  console.log(`\nJSON report written to ${outputPath}`);

  if (
    newCinemas.length > 0 ||
    results.some(
      ({ formatDisagreements, soldOutNeverRead }) =>
        formatDisagreements.length > 0 || soldOutNeverRead,
    )
  ) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`FATAL: ${err.message}`);
  process.exit(1);
});
