const cheerio = require("cheerio");
const { fromZonedTime } = require("date-fns-tz");
const { fetchText } = require("scripts/common/utils");
const { dailyCache } = require("scripts/common/cache");
const {
  withCamoufoxSession,
} = require("scripts/common/get-page-with-camoufox");
const { getAttributesFor } = require("./utils");
const getPageWithPlaywright = require("./common/get-page-with-playwright");

// Each check returns true if the venue still has the listing, false if the venue
// has removed it, and null if it couldn't be checked: the site was down or
// refused us, or the link carries no ID to look up. Only false means the listing
// is stale. A null must never be read as either answer.

// ---------------------------------------------------------------------------
// Cineworld listing verification
// ---------------------------------------------------------------------------

const CINEWORLD_DOMAIN = "https://www.cineworld.co.uk";

// Session ID as Cineworld writes it in its booking links, e.g. "046-256688".
// Older links carried the two halves as query params instead.
function getCineworldSessionId(url) {
  const u = new URL(url);
  const m = u.pathname.match(/\/order\/showtimes\/(\d+-\d+)/);
  if (m) return m[1];
  const site = u.searchParams.get("site") || u.searchParams.get("sitecode");
  const id = u.searchParams.get("id");
  return site && id ? `${site}-${id}` : null;
}

// Cineworld refuses plain requests to its API from some runners with a 403, in
// which case the call is made from inside one of its pages in Camoufox, as the
// retrieve in clusterflick/scripts does. `#___gatsby` is only on the real page,
// so waiting for it waits out a bot challenge.
async function fetchCineworldSchedule(venueId, url) {
  const res = await fetch(url);
  if (res.ok) return res.text();
  if (res.status !== 403) throw new Error(`Unexpected ${res.status}`);

  return withCamoufoxSession((getPage) =>
    getPage(
      `${CINEWORLD_DOMAIN}/cinemas`,
      `cineworld-verify-${venueId}`,
      async (page) => {
        await page.waitForSelector("#___gatsby", { state: "attached" });
        const result = await page.evaluate(async (apiUrl) => {
          const response = await fetch(apiUrl);
          return { status: response.status, body: await response.text() };
        }, url);
        if (result.status !== 200) {
          throw new Error(`Unexpected ${result.status} from inside the page`);
        }
        return result.body;
      },
    ),
  );
}

// Every session ID in the venue's live schedule for the next year. Fetched once
// per venue however many listings are being checked.
const cineworldSessions = new Map();
function getCineworldSessions(venueId) {
  if (!cineworldSessions.has(venueId)) {
    const load = async () => {
      const { cinemaId } = getAttributesFor(venueId);
      const now = new Date();
      const nextYear = new Date(now);
      nextYear.setFullYear(now.getFullYear() + 1);
      const params = new URLSearchParams({
        theaters: JSON.stringify({ id: cinemaId, timeZone: "Europe/London" }),
        from: `${now.toISOString().slice(0, 10)}T00:00:00`,
        to: `${nextYear.toISOString().slice(0, 10)}T23:59:59`,
      });
      const body = await fetchCineworldSchedule(
        venueId,
        `${CINEWORLD_DOMAIN}/api/gatsby-source-boxofficeapi/schedule?${params}`,
      );
      const schedule = JSON.stringify(JSON.parse(body)[cinemaId] ?? null);
      const ids = new Set(
        [...schedule.matchAll(/\/order\/showtimes\/(\d+-\d+)/g)].map(
          (m) => m[1],
        ),
      );
      // An empty schedule would make every listing look stale
      if (ids.size === 0) throw new Error("No sessions in the live schedule");
      return ids;
    };
    cineworldSessions.set(venueId, load());
  }
  return cineworldSessions.get(venueId);
}

// Check if a Cineworld performance is still in the venue's live schedule.
async function verifyCineworldListing(url, venueId) {
  try {
    const sessionId = getCineworldSessionId(url);
    if (!sessionId) return null; // can't extract ID
    return (await getCineworldSessions(venueId)).has(sessionId);
  } catch (err) {
    console.warn(`  [Cineworld] Error verifying ${url}: ${err.message}`);
    return null;
  }
}

// ---------------------------------------------------------------------------
// The Nickel listing verification
// ---------------------------------------------------------------------------

// Check if a Nickel screening still exists via their API.
// A removed one is a 404 or an error body.
async function verifyNickelListing(url) {
  try {
    const u = new URL(url);
    const m = u.pathname.match(/\/screening\/(\d+)/);
    if (!m) return null; // can't extract ID
    const id = m[1];

    const res = await fetch(`https://thenickel.co.uk/api/screenings/${id}`);
    if (res.status === 404) return false;
    if (!res.ok) return null;

    const data = await res.json();
    return !(data && data.error);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Vue cinema listing verification
// ---------------------------------------------------------------------------

// Check if a Vue showing still exists via their API.
async function verifyVueListing(url) {
  try {
    const cleaned = url.replace(/([^:])\/\/+/g, "$1/");
    const u = new URL(cleaned);
    const m = u.pathname.match(/\/book-tickets\/summary\/(\d+)\/[^/]+\/(\d+)/);
    if (!m) return null; // can't extract IDs
    const [, cinemaId, showingId] = m;

    const apiUrl = `https://www.myvue.com/api/microservice/showings/cinemas/${cinemaId}/showings/${showingId}`;
    const result = await getPageWithPlaywright(
      cleaned,
      `vue-verify-${showingId}`,
      async (page) => {
        await page.waitForLoadState();
        return page.evaluate(async (apiUrl) => {
          const res = await fetch(apiUrl, {
            headers: { Accept: "application/json" },
          });
          const data = await res.json().catch(() => null);
          return { status: res.status, data };
        }, apiUrl);
      },
    );

    if (result.status === 404) return false;
    if (result.status === 400) {
      const msg =
        result.data?.innerErrorMessage || result.data?.errorMessage || "";
      if (msg.toLowerCase().includes("is not found")) return false;
      console.warn(`  [Vue] Unexpected 400 for ${url}: ${msg}`);
      return null;
    } else if (result.status !== 200) {
      console.warn(`  [Vue] Unexpected ${result.status} for ${url}`);
      return null;
    }

    return true;
  } catch (err) {
    console.warn(`  [Vue] Error verifying ${url}: ${err.message}`);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Vista VistaWebClient ocapi helper (Curzon + Odeon share the same backend)
// ---------------------------------------------------------------------------

// Navigate to pageUrl in Playwright (establishing session/auth), then call the
// ocapi showtimes endpoint from within the browser context.
// Returns false if the showtime has been removed (404) and true if it's there.
// Anything else throws, which also keeps a refusal out of the day's cache.
async function verifyVistaListing(pageUrl, apiUrl, label) {
  const result = await getPageWithPlaywright(
    pageUrl,
    `${label}-verify-${apiUrl.split("/").pop()}`,
    async (page) => {
      await page.waitForLoadState();
      const result = await page.evaluate(async (apiUrl) => {
        const authToken = window.initialData?.api?.authToken || null;
        const headers = { Accept: "application/json" };
        if (authToken) headers["Authorization"] = `Bearer ${authToken}`;
        const res = await fetch(apiUrl, { headers });
        const isChallenge = [document.title, await res.text()].some((text) =>
          text.includes("Just a moment..."),
        );
        return { status: res.status, hasAuth: !!authToken, isChallenge };
      }, apiUrl);
      if (result.status === 200 || result.status === 404) return result;
      if (result.isChallenge) {
        return new Error(`Blocked by Cloudflare (${result.status})`);
      }
      return new Error(
        `Unexpected ${result.status}${result.hasAuth ? "" : " (no auth token)"}`,
      );
    },
  );
  return result.status === 200;
}

// ---------------------------------------------------------------------------
// Curzon listing verification
// ---------------------------------------------------------------------------

// Check if a Curzon showtime still exists via the Vista ocapi.
async function verifyCurzonListing(url) {
  try {
    const u = new URL(url);
    const m = u.pathname.match(/\/ticketing\/seats\/([^/]+)/);
    if (!m) return null; // can't extract ID
    const showtimeId = m[1];
    const apiUrl = `https://vwc.curzon.com/WSVistaWebClient/ocapi/v1/showtimes/${showtimeId}`;
    return await verifyVistaListing(url, apiUrl, "Curzon");
  } catch (err) {
    console.warn(`  [Curzon] Error verifying ${url}: ${err.message}`);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Odeon listing verification
// ---------------------------------------------------------------------------

const ODEON_ATTEMPTS = 3;
const ODEON_RETRY_MS = 5_000;

// Check if an Odeon showtime still exists via the Vista ocapi.
async function verifyOdeonListing(url) {
  try {
    const u = new URL(url);
    const showtimeId = u.searchParams.get("showtimeId");
    if (!showtimeId) return null; // can't extract ID
    const apiUrl = `https://vwc.odeon.co.uk/WSVistaWebClient/ocapi/v1/showtimes/${showtimeId}`;
    // The call from inside the page intermittently dies with "Failed to fetch",
    // and the same listing verifies fine when asked again.
    for (let attempt = 1; ; attempt++) {
      try {
        return await verifyVistaListing(url, apiUrl, "Odeon");
      } catch (err) {
        if (attempt >= ODEON_ATTEMPTS) throw err;
        await new Promise((resolve) => setTimeout(resolve, ODEON_RETRY_MS));
      }
    }
  } catch (err) {
    console.warn(`  [Odeon] Error verifying ${url}: ${err.message}`);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Everyman Cinema listing verification
// ---------------------------------------------------------------------------

// Check if an Everyman showing still exists via their ticketing API.
// Without session cookies the API returns 500 + nulls for both valid and
// deleted sessions, so we use Playwright to make the call from within a
// browser context that has the necessary cookies established.
async function verifyEverymanListing(url) {
  try {
    // Strip any malformed query params (CG sometimes appends &x-wwm-soldout=1)
    const cleaned = url.replace(/&[^?].*$/, "");
    const u = new URL(cleaned);
    const m = u.pathname.match(/\/launch\/ticketing\/([^/?]+)/);
    if (!m) return null; // can't extract token
    const token = m[1];

    const apiUrl = `https://purchase.everymancinema.com/api/launch/ticketing/${token}`;
    const result = await getPageWithPlaywright(
      cleaned,
      `everyman-verify-${token}`,
      async (page) => {
        await page.waitForLoadState();
        return page.evaluate(async (apiUrl) => {
          const res = await fetch(apiUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ selectedLanguageCulture: null }),
          });
          return { status: res.status };
        }, apiUrl);
      },
    );

    if (result.status === 200) return true;
    if (result.status === 500) return false;
    console.warn(`  [Everyman] Unexpected ${result.status} for ${url}`);
    return null;
  } catch (err) {
    console.warn(`  [Everyman] Error verifying ${url}: ${err.message}`);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Picturehouses listing verification
// ---------------------------------------------------------------------------

// Check if a Picturehouses showtime still exists via their scheduled-movies API.
// CG links for Picturehouses are film-level (/movie-details/{cinemaId}/{filmCode}/),
// so we fetch all currently-scheduled films at the venue and check whether the
// specific film still has a showtime matching the CG entry's time.
//
// The API returns Showtime as UK local time with no timezone marker; we use
// date-fns-tz to parse it as Europe/London before comparing against our UTC times.
async function verifyPicturehousesListing(url, screening) {
  try {
    const u = new URL(url);
    const m = u.pathname.match(/\/movie-details\/(\d+)\/([^/]+)/);
    if (!m) return null; // can't extract IDs
    const [, cinemaId, filmCode] = m;

    const res = await fetch(
      "https://www.picturehouses.com/api/scheduled-movies-ajax",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `cinema_id=${cinemaId}`,
      },
    );
    if (!res.ok) return null;

    const data = await res.json();
    if (data.response !== "success") return null;

    const film = (data.movies || []).find(
      (movie) => movie.ScheduledFilmId === filmCode,
    );
    if (!film) return false; // film no longer scheduled at this venue

    const TIME_TOLERANCE_MS = 5 * 60 * 1000;
    return (film.show_times || []).some((st) => {
      // Showtime is UK local time with no TZ marker — parse as Europe/London
      const stMs = fromZonedTime(st.Showtime, "Europe/London").getTime();
      return Math.abs(stMs - screening.timeMs) <= TIME_TOLERANCE_MS;
    });
  } catch (err) {
    console.warn(`  [Picturehouses] Error verifying ${url}: ${err.message}`);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Prince Charles Cinema listing verification
// ---------------------------------------------------------------------------

// Check if a PCC showtime still exists by fetching the booking page.
// A removed showtime returns a page containing "Sorry, the showtime is not available."
async function verifyPrinceCharlesListing(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const text = await res.text();
    return !text.includes("showtime is not available");
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Forest Cinema listing verification
// ---------------------------------------------------------------------------

// Check if a Forest Cinema screening still exists by fetching the event page
// and looking for the date panel + matching performance time.
// The page has `.panel_YYYYMMDD` containers with `a.perfButton` elements
// showing the time (e.g. "15:45").
async function verifyForestCinemaListing(url, screening) {
  try {
    const eventId = new URL(url).pathname.split("/").pop();
    const html = await dailyCache(`forest-event-${eventId}`, () =>
      fetchText(url),
    );
    const $ = cheerio.load(html);

    const d = new Date(screening.timeMs);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const panel = $(`.panel_${yyyy}${mm}${dd}`);
    if (panel.length === 0) return false;

    const hh = String(d.getHours()).padStart(2, "0");
    const min = String(d.getMinutes()).padStart(2, "0");
    const expectedTime = `${hh}:${min}`;

    const times = panel
      .find("a.perfButton")
      .map((_, el) => $(el).text().trim())
      .get();

    return times.includes(expectedTime);
  } catch (err) {
    console.warn(`  [Forest Cinema] Error verifying ${url}: ${err.message}`);
    return null;
  }
}

// ---------------------------------------------------------------------------
// The Castle Cinema listing verification
// ---------------------------------------------------------------------------

// Check if a Castle Cinema booking is still valid by fetching the page and
// looking for `.OLCT_errorBox` indicating the performance has been removed.
async function verifyCastleCinemaListing(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const html = await res.text();
    const $ = cheerio.load(html);
    const errorText = $(".OLCT_errorBox").text().toLowerCase();
    if (errorText.includes("performance has expired")) {
      return false;
    }
    return true;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// The Lexi Cinema listing verification
// ---------------------------------------------------------------------------

// The Lexi's home page carries its whole programme as JSON, one entry per
// performance. The booking page is no use here: it answers 200 for a removed
// performance too.
let lexiHomePage = null;

// Check if a Lexi performance is still in the venue's programme.
async function verifyLexiListing(url) {
  try {
    const m = url.match(/TcsPerformance_(\d+)/);
    if (!m) return null; // can't extract ID
    lexiHomePage ??= fetchText(
      "https://thelexicinema.co.uk/TheLexiCinema.dll/Home",
    );
    const performanceIds = new Set(
      [...(await lexiHomePage).matchAll(/TcsPerformance_(\d+)/g)].map(
        (match) => match[1],
      ),
    );
    // An empty programme would make every listing look stale
    if (performanceIds.size === 0) throw new Error("No performances found");
    return performanceIds.has(m[1]);
  } catch (err) {
    console.warn(`  [Lexi] Error verifying ${url}: ${err.message}`);
    return null;
  }
}

// ---------------------------------------------------------------------------

module.exports = {
  verifyCineworldListing,
  verifyNickelListing,
  verifyVueListing,
  verifyCurzonListing,
  verifyOdeonListing,
  verifyEverymanListing,
  verifyPicturehousesListing,
  verifyPrinceCharlesListing,
  verifyForestCinemaListing,
  verifyCastleCinemaListing,
  verifyLexiListing,
};
