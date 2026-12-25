# Local UI capture

`scripts/capture-ui.mjs` captures matched screenshots of the running local app at 1280 and 390 px wide with one command. It drives the Chrome or Chromium already installed on the machine over the DevTools protocol, so it needs no Playwright and no extra package.

It reads the same `screens.json` that the faldi-verify screenshot gate uses and writes the same file names, so `check-evidence.mjs` can read the output.

## Run it

1. Start the app. `node scripts/local-stack.mjs start` starts local D1, the Worker and Vite on port 3001, so `/api` data is available. Plain `pnpm dev --port 3001` also works, but the `/api` calls then return 502 and the log records them.
2. Put a `screens.json` in a task folder outside the repository, or in an ignored folder such as `.faldi/<task>`:

   ```json
   {
     "baseUrl": "http://127.0.0.1:3001",
     "screens": [
       { "name": "home", "path": "/" },
       { "name": "home-commodity-search", "path": "/", "steps": [
         { "click": "button[aria-haspopup=\"listbox\"]" },
         { "fill": "input[placeholder^=\"Cari komoditas\"]", "value": "cabai" },
         { "expectText": "Cabai Rawit" }
       ] }
     ]
   }
   ```

3. Capture:

   ```sh
   node scripts/capture-ui.mjs --task .faldi/<task> --phase before   # before editing
   node scripts/capture-ui.mjs --task .faldi/<task> --phase after    # after the change
   ```

4. Open every PNG. A file on disk is not evidence until you have looked at it.

## Output

- `<screen>__<viewport>__<phase>.png`: a full-page capture of the final state.
- `<screen>__<viewport>__<phase>__stepNN.png`: the state after each `click`, `fill`, `press`, `goto`, `waitFor` or `wait` step.
- `console-<phase>.json`: console errors and warnings, page exceptions, failed requests, 5xx responses, blocked requests and any capture error, for each view. Running `record-capture.mjs` afterwards replaces this file, so read the errors first and pass their count with `--errors <n>`.

## Viewports and steps

- With no `viewports` block, it captures `desktop` at 1280×800 and `mobile` at 390×844 with touch emulation. A custom block takes `width`, `height`, `isMobile`, `hasTouch` and `deviceScaleFactor`.
- Steps: `click` (a real mouse click at the element's centre), `fill` with `value`, `press` (`Enter`, `Tab`, `Escape`, the arrow keys, `Home`, `End`, `Backspace`, `Space` or a single character), `goto`, `waitFor` (a visible selector) and `wait` (in milliseconds).
- Checks: `expectText` (text appears on the page) and `expectUrl` (the URL contains a value). They take no screenshot.
- Every view must fit its width. Horizontal overflow fails the view unless the screen sets `"allowOverflow": true`.
- `gap`, `gaps` and `"before": "n/a - ..."` work as in the screenshot gate.

## When it is ready to capture

After each navigation or step, it waits until all of these hold:

- No requests are in flight and none started in the quiet window (`--quiet <ms>`, default 500).
- The DOM has not changed and no long task has run in the quiet window, checked in an idle callback.
- Fonts have loaded.
- CSS animations and transitions have finished; infinite ones, such as spinners, are ignored.
- An optional extra settle time (`--settle <ms>`, default 0) has passed.

Views run in parallel, two at a time by default (`--concurrency <n>`). Each view gets its own window, and all views share one browser profile, so the HTTP cache stays warm. Cookies and local storage are shared too: if one screen's steps write state that another screen reads, pass `--concurrency 1` to run the screens in order.

To capture the full page, it grows the viewport to the content height and waits for the page to settle again before taking the screenshot. Resize-driven renders, such as the trend chart's width measurement, therefore finish before the capture.

## Failures and exit codes

| Exit | Meaning |
|---|---|
| 0 | Every view captured and passed its checks |
| 1 | At least one view failed: a navigation network error, an HTTP status of 400 or above on the page, a step that timed out (`--timeout`, default 30000 ms) or a failed check. The other views still run, and the reasons are in `console-<phase>.json`. |
| 2 | A usage or config error: a missing `--task`, invalid JSON, a bad screen or viewport name, an unknown step or a non-loopback URL |
| 3 | A setup error: no browser found, or nothing listening at `baseUrl`. It checks this before launching a browser. |

## Private data

- It only captures loopback URLs (`localhost`, `127.0.0.1`, `::1`) unless you pass `--allow-remote`.
- `--block-external` fails requests to other origins, such as map tiles and Turnstile.
- `--read-only` fails non-GET requests, so a flow cannot write data.
- Blocked requests are listed in the log and do not count as errors. Each run uses a fresh temporary browser profile, deleted afterwards, and uploads nothing.
- Check the PNGs for personal data before publishing any of them.

## Browser

It looks for `CHROME_PATH` first, then the standard Chrome or Chromium install paths on Linux, macOS and Windows. Set `CHROME_PATH` to use another local Chromium build.
