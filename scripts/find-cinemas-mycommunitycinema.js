// Data from https://mycommunitycinema.org.uk/
const path = require("node:path");
const { readJSON } = require("scripts/common/utils");
const distanceInKmBetweenCoordinates = require("scripts/common/distance-in-km-between-coordinates");
const { isInLondon } = require("./utils");
const { getAllCinemaNames, getCinema } = require("scripts/cinemas");

const nonMatchStatus = {
  // Add any known closed or excluded venues here
  "Classic Cinema Club - Ealing":
    "Not running -- its site doesn't resolve, and no recent events on its social media",
  "Classic Cinema Club At The Ealing Film &amp; Music Festival":
    "Not running -- its site doesn't resolve, and no recent events on its social media",
  "Das Kino": "Not running",
  "Deptford Cinema": "Closed -- http://deptfordcinema.org/",
  Screen25: "Not running -- on hold indefinitely, per its Facebook page",
};

async function findCinemasMyCommunity() {
  const cinemaNames = getAllCinemaNames();
  const cinemas = cinemaNames.map((cinemaName) => getCinema(cinemaName));

  const data = await readJSON(
    path.resolve(__dirname, "../data/mycommunitycinema.json"),
  );
  let count = 0;

  for (const { name, lat, lng, link } of data.cinemas) {
    if (!name) continue;
    if (!lat || !lng) {
      console.warn(`${name} missing coordinates`);
      continue;
    }

    const location = { lat: parseFloat(lat), lon: parseFloat(lng) };

    if (!(await isInLondon(location.lat, location.lon))) {
      continue;
    }

    const cinemaDistances = cinemas
      .map(({ attributes: cinema }) => {
        const distance = distanceInKmBetweenCoordinates(cinema.geo, location);
        return { distance, name: cinema.name };
      })
      .sort((a, b) => a.distance - b.distance);

    const closest = cinemaDistances[0];
    if (closest.distance <= 0.1) {
      continue;
    } else {
      if (nonMatchStatus[name]) continue;

      count++;
      console.log(
        `${count}. Review cinema "${name}" [${link ? link : "No link"}]`,
      );
      console.log(
        ` - Closest match is "${closest.name}", ${Math.round(closest.distance * 1000)}m away`,
      );
      console.log();
    }
  }

  console.log(`Total new cinemas to review: ${count}`);
}

findCinemasMyCommunity();
