// Downloads the last seven complete days of the Showtimes API archive, and what
// we had published for the same days, for compare-showtimes-api.js.
//
// Usage: node scripts/download-showtimes-api.js [last-date]
//
//   last-date - the last day to compare, yyyy-MM-dd; yesterday if left out
//
// Writes to showtimes-api-data/:
//   index.json               - the days, and the release compared for each
//   archive/<date>.csv       - every UK showing they held that started that day
//   transformed/<date>/<id>  - each of our cinemas' files, from that release
//
// The archive only holds showings that have started, one file a day, written the
// morning after. So each day is compared with the first release we published on
// it: what a reader looking that morning would have seen.
//
// Everything here is public, so no token is needed. The release for each day
// comes from our own release log rather than the releases API, which times out
// listing releases with ~550 assets each (see find-dataset-releases.js).

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { formatInTimeZone } = require("date-fns-tz");
const { fetchText, fetchWithRetry } = require("scripts/common/utils");
const { getAllCinemaNames, getCinemaAttributes } = require("scripts/cinemas");

const DAYS = 7;
const CONCURRENCY = 10;
const OUTPUT_DIR = path.join(__dirname, "..", "showtimes-api-data");

const getArchiveUrl = (date) =>
  `https://api.showtimes-api.com/archive/showtimes/gb/${date}.csv.gz`;
const getReleaseLogUrl = (month) =>
  `https://github.com/clusterflick/data-analysed/releases/download/release-log-${month}/release-log.jsonl`;
const getVenueUrl = (tag, venueId) =>
  `https://github.com/clusterflick/data-transformed/releases/download/${tag}/${venueId}`;

// Dates are handled as yyyy-MM-dd strings, stepped at midday UTC so a clock
// change can't skip or repeat one.
function addDays(date, days) {
  const next = new Date(`${date}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

const getLondonDate = (value) =>
  formatInTimeZone(new Date(value), "Europe/London", "yyyy-MM-dd");

function getDates(lastDate) {
  return Array.from({ length: DAYS }, (_, i) =>
    addDays(lastDate, i - DAYS + 1),
  );
}

async function getReleases(dates) {
  const months = [
    ...new Set(dates.map((date) => date.slice(0, 7).replace("-", ""))),
  ];
  const logs = await Promise.all(
    months.map((month) => fetchText(getReleaseLogUrl(month))),
  );
  const releases = logs
    .flatMap((log) => log.split("\n").filter(Boolean))
    .map((line) => JSON.parse(line))
    .filter(({ dataset }) => dataset === "data")
    .sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));

  return dates.flatMap((date) => {
    const release = releases.find(
      ({ publishedAt }) => getLondonDate(publishedAt) === date,
    );
    // A failed pipeline can leave a day with no release at all. There is
    // nothing of ours to hold that day's archive against, so it is left out.
    if (!release) {
      console.warn(`⚠️  No release was published on ${date}, skipping it`);
      return [];
    }
    return [{ date, tag: release.tag, publishedAt: release.publishedAt }];
  });
}

async function downloadArchive(date) {
  const url = getArchiveUrl(date);
  const response = await fetchWithRetry(url);
  if (!response.ok) {
    throw new Error(`No archive for ${date}: ${response.status} from ${url}`);
  }
  const csv = zlib.gunzipSync(Buffer.from(await response.arrayBuffer()));
  fs.writeFileSync(path.join(OUTPUT_DIR, "archive", `${date}.csv`), csv);
}

// Returns whether the release had the venue. One added since has no file in an
// older release, which is the only thing a 404 can mean here.
async function downloadVenue({ date, tag }, venueId) {
  const response = await fetchWithRetry(getVenueUrl(tag, venueId));
  if (response.status === 404) return false;
  if (!response.ok) {
    throw new Error(`${response.status} fetching ${venueId} from ${tag}`);
  }
  fs.writeFileSync(
    path.join(OUTPUT_DIR, "transformed", date, venueId),
    await response.text(),
  );
  return true;
}

async function main() {
  const lastDate = process.argv[2] || addDays(getLondonDate(new Date()), -1);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(lastDate)) {
    throw new Error(`Expected a yyyy-MM-dd date, got "${lastDate}"`);
  }

  const days = await getReleases(getDates(lastDate));
  if (days.length === 0) throw new Error("No releases to compare");

  // Their archive covers cinemas, so those are the only venues of ours it can be
  // matched to. The pubs, halls and galleries would be 400 more files a day.
  const venueIds = getAllCinemaNames().filter(
    (id) => getCinemaAttributes(id).programming === "cinema",
  );

  fs.rmSync(OUTPUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(path.join(OUTPUT_DIR, "archive"), { recursive: true });
  days.forEach(({ date }) =>
    fs.mkdirSync(path.join(OUTPUT_DIR, "transformed", date), {
      recursive: true,
    }),
  );

  console.log(
    `Fetching ${days.length} days: ${days.length} archive files and ${days.length * venueIds.length} venue files`,
  );
  await Promise.all(days.map(({ date }) => downloadArchive(date)));

  const queue = days.flatMap((day) => venueIds.map((id) => [day, id]));
  let missing = 0;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (queue.length > 0) {
        const [day, venueId] = queue.shift();
        if (!(await downloadVenue(day, venueId))) missing += 1;
      }
    }),
  );
  if (missing > 0) {
    console.log(`${missing} venue files weren't in the release for their day`);
  }

  // Written last, so it only ever describes a complete download
  fs.writeFileSync(
    path.join(OUTPUT_DIR, "index.json"),
    JSON.stringify({ days }, null, 2),
  );
  console.log(`Data saved to ${OUTPUT_DIR}`);
}

main().catch((err) => {
  console.error(`FATAL: ${err.message}`);
  process.exit(1);
});
