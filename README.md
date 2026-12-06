# Cache by Calendar

A progressive web app for the geocaching calendar blackout: on every one of the 366 days of the year, find every cache type, size, difficulty and terrain.

Finds from every year count toward the same calendar day, so a find on June 1, 2019 and one on June 1, 2026 both fill in June 1.

## Use it

1. On geocaching.com, open [Pocket Queries](https://www.geocaching.com/pocket/) (Premium) and click **Add to Queue** under **My Finds**. It can run once every 3 days.
2. Your finds arrive by email as a `.zip`, and also show up under **Pocket Queries Ready for Download**.
3. Open the app and tap **Import**, or drop the file onto the page. Either the `.zip` or the `.gpx` inside it works.
4. **Day** shows the checklist for one calendar day. Swipe or use the arrows to move between days, and tap a requirement to list the caches behind it.
5. **Calendar** colors every day by completion. Choose a requirement under **Show**, or tap a row under **Coverage**, to see which days are still missing it.
6. **Today** returns to today's date from anywhere.

Settings control which cache types and sizes count toward a blackout. By default the cache types are Traditional, Multi-Cache, Mystery, Letterbox, Wherigo, EarthCache, Virtual, Event and CITO (Cache In Trash Out). Difficulty and terrain always cover 1 through 5 in half steps. Everything is stored locally in the browser (IndexedDB), and the app works offline once it has loaded.

## How finds are dated

Each cache is placed on the date of your Found it, Attended or Webcam Photo Taken log. Timestamped logs are converted to Pacific time, which is how geocaching.com records log dates, so an evening find doesn't slip into the next day in UTC.

## Development

It's plain HTML, CSS and JavaScript with no build step. Serve the folder over HTTP; the service worker needs `localhost` or HTTPS:

```bash
npx serve .
```

To host it, enable GitHub Pages for the repository root. All paths are relative, so it also works from a subpath.
