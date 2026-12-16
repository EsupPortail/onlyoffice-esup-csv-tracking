# CSV Tracking for ONLYOFFICE

CSV Tracking refreshes an online CSV in ONLYOFFICE Spreadsheet Editor. It matches rows by a stable identifier so annotations stay with the right record. It can extend formulas to new rows and refresh pivot tables built on the imported data.

## Install

CSV Tracking targets ONLYOFFICE Docs 9.1 or later. The interface defaults to English and supports French when the editor uses a French locale.

For a quick start, open a spreadsheet in editing mode, go to **Plugins → Plugin Manager**, find **CSV Tracking** (**Suivi CSV** in French) and select **Install**.

### Choose a deployment

> [!IMPORTANT]
> For production exports containing financial or personal data, we recommend hosting CSV Tracking on a dedicated HTTPS origin controlled by your institution. This lets administrators review updates before deployment, limit the export’s CORS allowlist and keep the panel’s browser storage separate from unrelated applications.

| Option | Best suited for | What to check |
| --- | --- | --- |
| ONLYOFFICE Marketplace | Quick installation and evaluation with sample data | Check the panel’s actual origin and browser permissions for internal exports. |
| Local installation on ONLYOFFICE Docs | Making a reviewed version available to all users on a server | Plugins served from the same origin may share browser storage. |
| Dedicated institutional origin | Sensitive exports and centrally managed deployments | Configure the editor integration, HTTPS hosting and export permissions. |

The browser uses the panel’s origin (scheme, host and port) to scope access to storage and cross-origin responses. A separate folder alone does not isolate a plugin. If the panel shares an origin with other plugins, leave **Remember** unchecked. See [token storage](#connect-a-csv) and [Local Network Access](#local-network-access).

### Host the panel on a dedicated origin

1. Check out the release you have reviewed. Publish the **contents** of [`plugin/`](plugin/) on a dedicated HTTPS host such as `https://csv-tracking.example.org`. Keep the directory structure intact. Verify that `/config.json` returns the manifest and `/index.html` returns the panel from a user’s browser.
2. Allow the editor to embed the panel. If the editor fetches the manifest across origins, configure the static host to allow the editor’s origin to read `config.json`. This is separate from the export server’s CORS policy.
3. In the application that creates `DocsAPI.DocEditor`, append the manifest URL to [`editorConfig.plugins.pluginsData`](https://api.onlyoffice.com/docs/docs-api/usage-api/config/editor/plugins/). Preserve existing entries. The following example shows only the relevant part of the editor configuration.

   ```json
   {
     "editorConfig": {
       "plugins": {
         "pluginsData": ["https://csv-tracking.example.org/config.json"]
       }
     }
   }
   ```

4. If the export runs on another origin, follow the [CORS instructions](#cors-for-cross-origin-deployments) with `https://csv-tracking.example.org` as the allowed origin on the export route.
5. Reopen the spreadsheet and launch CSV Tracking. In the browser’s Network tab, verify that the panel’s `index.html` loads from the dedicated host. Try a [sample export](#try-two-sample-exports) with a test token and confirm the cross-origin CSV request sends the expected `Origin` header.

**External dependency.** [The panel](plugin/index.html) loads the ONLYOFFICE plugin SDK from `https://onlyoffice.github.io/sdkjs-plugins/v1/plugins.js`. This script runs in the panel’s context even when you host the plugin yourself. For a deployment without external script requests, serve a reviewed, compatible copy of the SDK locally, update the script URL in `index.html` and test the integration before rollout.

### Install locally on ONLYOFFICE Docs

For a standard Linux installation, run these commands from the reviewed checkout on the Document Server host to create a new plugin directory and copy the files:

```bash
dest=/var/www/onlyoffice/documentserver/sdkjs-plugins/esup-csv-tracking
sudo mkdir "$dest" && sudo cp -R plugin/. "$dest/"
```

Verify that `config.json` sits directly inside `esup-csv-tracking/` and that the server can read the files. For Docker, mount the reviewed `plugin/` directory at the same destination inside the container so it survives container replacement.

Reopen a spreadsheet in editing mode and look for CSV Tracking under **Plugins**. A service restart may be needed. Verify the panel URL and test an export as described above before enabling token storage. See [ONLYOFFICE Docs on-premises installation](https://api.onlyoffice.com/docs/plugins/development-workflow/installing-and-testing/docs-on-premises-installation/) for other platforms.

### Install the archive in ONLYOFFICE Desktop Editors

Run `npm run package` from the repository root with `zip` installed. In [Desktop Editors](https://api.onlyoffice.com/docs/plugins/development-workflow/installing-and-testing/desktop-editors-installation/), open **Plugins → Plugin Manager → Install plugin manually**, select `onlyoffice-esup-csv-tracking.plugin` and click **Open**. This installs the plugin on that workstation.

## Connect a CSV

- Paste the export URL and token, then select **Analyze CSV**. Check the delimiter and preview, choose the key column and column types, then select **Save and import**.
- Add annotations and formulas to the right of the imported columns. Each data row needs a unique, stable key. The key stays text so leading zeroes survive.
- Share the workbook to share the source settings. When entering a token in a configured workbook, each reader must paste the URL from the export application. The plugin sends the token only if that URL matches the workbook's export URL.

**Remember** saves the token in this browser’s `localStorage` for the workbook and export URL so the plugin can refresh on open. On a shared origin such as `https://onlyoffice.github.io`, other plugins running in the same storage partition may be able to read it. Different URL paths do not isolate storage. Leave **Remember** unchecked on shared origins and use a revocable, read-only token scoped to the export.

The source must return UTF-8 `text/csv` and accept the token in the `Authorization: Bearer` header. The URL must use HTTPS and may not include credentials, query parameters, or a fragment.

## Workbook sheets

The first import creates two sheets. Keep their names unchanged so refreshes and pivot table updates can find them.

| Sheet | Contents |
| --- | --- |
| `CSV_Tracking` | Imported records, with your notes and formulas to the right. Leave the keys intact. |
| `Configuration suivi CSV` | Shared export URL, delimiter, key, column types and refresh settings. Leave this sheet unchanged. The token is never saved here. |

## Try two sample exports

1. Download [projects-v1.csv](docs/examples/projects-v1.csv) and [projects-v2.csv](docs/examples/projects-v2.csv). Serve the first file through the authenticated endpoint described below. The plugin reads a URL, so a local file or a GitHub preview link won't work directly.
2. Analyze the export. Choose **Comma**, `project_id` as the key and **Number** for `hours`. Import the rows.
3. In `CSV_Tracking`, enter `Notes` in F1 and `Review design` in F2 beside project `0001`. Enter `Days` in G1 and `=E2/8` in G2. Fill the formula down through G4.
4. Serve the second file at the same URL and refresh. Project `0001` moves within the export and now has 18.5 hours. Its note stays with it. Project `0004` appears on a new row with a formula for 0.75 days.

## Make your web application compatible

Expose a direct HTTPS endpoint that returns the records the current user is allowed to see. Authenticate the request with `Authorization: Bearer <token>` and return `401 Unauthorized` for a missing or invalid token. The plugin sends a `GET` without cookies and refuses redirects. The export URL must not contain credentials, a query string, or a fragment.

Return `200 OK` with `Content-Type: text/csv; charset=utf-8`. Include a header row with unique, nonempty column names and the same number of fields in every data row. Use a comma, semicolon, or tab as the delimiter. Quote fields containing a delimiter, a line break, or a quote. Inside a quoted field, write a literal double quote as two double quotes.

Include a key such as `record_id` that is unique within the export, nonempty, and stable across refreshes. The order of rows may change. The plugin keeps the key as text, so `0001` stays distinct from `1`. Keep configured column names stable. The plugin matches columns by header, even if they arrive in a different order.

The plugin rejects headers and text cells that start with `=`, `+`, `-`, or `@` after leading whitespace or control characters. CSV quoting alone does not make these values safe. Prefix such text with an apostrophe or encode it as safe display text before serializing it. For columns imported as numbers, use plain decimal values without currency symbols or thousands separators.

Blank lines, including whitespace-only lines, are skipped outside quoted fields. A row containing separators or an explicitly quoted empty field still undergoes validation. A missing key fails the import. Use a permanent application ID or UUID as the key. A row number changes when records are sorted or inserted.

### Same-origin deployment

A simple web deployment serves the editor, the plugin panel, and the CSV export through the same HTTPS origin. For example, a reverse proxy can serve them at different paths on `https://office.example.org`. Register the plugin from `https://office.example.org/plugins/csv-tracking/config.json` and use an export URL such as `https://office.example.org/exports/records.csv`. The plugin can fetch the CSV without any CORS configuration in this setup.

### Example request and response

Replace the example host and set `CSV_TRACKING_TOKEN` to a test token before running this command.

```sh
curl --include --fail-with-body \
  --header "Authorization: Bearer ${CSV_TRACKING_TOKEN}" \
  'https://office.example.org/exports/records.csv'
```

A successful response has these headers and a CSV body.

```http
HTTP/1.1 200 OK
Content-Type: text/csv; charset=utf-8
Cache-Control: no-store
```

```csv
record_id,project,description,hours
0001,North,"Review, phase 1",12.5
0002,West,"Approved by ""Operations""",8
0003,South,Preparation,3.75
```

In CSV Tracking, enter the export URL and token, select **Analyze CSV**, then choose **Comma**, `record_id` as the key, and **Number** for `hours`. Select **Keep data for rows missing from the next CSV** if the endpoint only returns recent or incremental records. Clear it for a full snapshot if rows absent from the source should have their imported values cleared. The key and any workbook annotations stay in place.

### CORS for cross-origin deployments

If the plugin panel and the export use different schemes, hostnames, or ports, the export server must allow the panel's actual origin.

Check the CSV request’s `Origin` header in the browser’s Network tab. A Marketplace installation may load the panel from `https://onlyoffice.github.io` even when the editor and export share a domain. Allow the exact panel origin only on the export route. CORS cannot restrict access to a specific plugin path on that origin. Validate the token and export permissions on every `GET`.

The export route must allow an unauthenticated `OPTIONS` preflight for the approved origin. For example, return `204 No Content` with these headers, substituting the actual panel origin for `<panel-origin>`.

```http
Access-Control-Allow-Origin: <panel-origin>
Access-Control-Allow-Methods: GET
Access-Control-Allow-Headers: Authorization
Vary: Origin
```

Include the matching `Access-Control-Allow-Origin` on the actual `GET` responses too, including `401`, so the plugin can report an expired or invalid token. Include `Vary: Origin` on those responses when the allowed origin is selected dynamically.

List `Authorization` explicitly in `Access-Control-Allow-Headers`. A wildcard does not cover it.

### Local Network Access

If the browser reports “Permission was denied for this request to access the `local` address space”, check which IP address the export hostname resolves to on the user’s device, including over VPN. A public panel connecting to a private address may require [Local Network Access permission](https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access) even when CORS is configured correctly.

Check the browser’s site permissions and whether the embedding pages delegate local network access to the plugin iframe. If delegation is unavailable, consider serving the editor, panel and export from the same internal HTTPS origin. Test in the editor even when curl succeeds.

### Check cross-origin access with curl

Replace the example URL and origin with your endpoint and the actual origin of the plugin panel. Set `CSV_TRACKING_TOKEN` to a test token. First simulate the browser's preflight without a token, then request the CSV.

```sh
url='https://app.example.org/exports/projects.csv'
origin='https://onlyoffice.github.io'

curl -i -X OPTIONS "$url" \
  -H "Origin: $origin" \
  -H 'Access-Control-Request-Method: GET' \
  -H 'Access-Control-Request-Headers: Authorization'

curl -i "$url" \
  -H "Origin: $origin" \
  -H "Authorization: Bearer ${CSV_TRACKING_TOKEN}"
```

Check the preflight headers above and look for `200 OK`, `Access-Control-Allow-Origin` and `Content-Type: text/csv; charset=utf-8` on the GET. Neither request should redirect. curl displays the headers without enforcing browser CORS rules. Confirm the result in the plugin too.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Browser denies access to the `local` address space | Check [Local Network Access](#local-network-access) permissions and iframe delegation. |
| curl succeeds but the plugin cannot reach the export | Inspect OPTIONS and GET in the browser's Network tab. Verify the panel origin and explicit authorization header allowance. |
| 401 or 403 | Check the token's expiry and the user's export permissions. |
| Redirect or HTML login page | Configure the export route to authenticate the bearer token directly, without redirecting to SSO. |
| Response rejected as a CSV | Check the GET content type and body, including any proxy-generated error page. |
| Delimiter detection fails | Check quoting and field counts, then select the delimiter manually. |
| Notes appear on the wrong records | Check whether the source changed or reused identifiers. |

## Video tutorial

https://github.com/user-attachments/assets/666d5975-c252-4df3-b7de-34d63aabab68

[Watch the tutorial with English narration (MP4)](docs/csv-tracking-tutorial.mp4). It shows how to import a payment CSV, convert cents to euros, format the new column as currency, and build a pivot table and pie chart that summarize payments by label. The final refresh adds a payment, extends the conversion formula, and updates the totals and chart while preserving a note on the original payment. The chart uses the two category rows selected in the tutorial. If a new category appears, include its row in the chart data range.

In a compatible player, choose English, French, Spanish, or German from the MP4 subtitle menu. The same tracks are also available as SRT files. [English](docs/csv-tracking-tutorial.en.srt) · [Français](docs/csv-tracking-tutorial.fr.srt) · [Español](docs/csv-tracking-tutorial.es.srt) · [Deutsch](docs/csv-tracking-tutorial.de.srt)

## Develop and test

This plugin is maintained with assistance from a large language model (LLM).

```sh
npm ci
npx playwright install chromium
npm test
npm run package
```

The unit tests cover CSV parsing and workbook refresh logic. The Playwright tests exercise the panel in Chromium with a simulated ONLYOFFICE bridge and fake CSVs. The packaged plugin contains only the contents of `plugin/`.

A separate Playwright E2E job runs on pull requests against ONLYOFFICE Docs 9.1.0 in Docker. It opens a disposable workbook, loads the plugin from the checkout, and serves two payment snapshots over local HTTPS. To run it locally from the repository root with Docker Compose and OpenSSL on Linux, first install the npm dependencies and Chromium as shown above.

```sh
export COMPOSE_FILE=test/e2e/compose.yml COMPOSE_PROJECT_NAME=csv-tracking-e2e
docker compose up -d --wait
npm run test:e2e
docker compose down -v
```

With the same container running, use `npm run tutorial:record` to capture a clean video with pauses for narration. The source MP4 is saved as `test-results-onlyoffice/tutorial-source.mp4`.

To narrate a new recording, review its timing and create a UTF-8 TSV with one cue per row. Use the existing [narration script](docs/csv-tracking-tutorial.narration.tsv) as a template. The `start` column is the cue start in seconds, `en` is the exact English narration, and the other columns hold the translations. Install FFmpeg, FFprobe, and Edge TTS, then run the generator with the source MP4, the timed script, and the desired output path.

```sh
python3 -m venv /tmp/csv-tracking-tts
/tmp/csv-tracking-tts/bin/pip install edge-tts==7.4.2
/tmp/csv-tracking-tts/bin/python scripts/narrate-video.py input.mp4 cues.tsv output.mp4 --rate +6%
```

The generator embeds selectable subtitle tracks in the MP4 and exports matching SRT files with identical timestamps. To remove an existing subtitle strip below the editor, pass `--crop-bottom` with its height in pixels.

Before submitting a release, smoke-test the packaged plugin in ONLYOFFICE Spreadsheet Editor. Verify English and French, the light and dark themes, the panel close action, and a refresh in an existing workbook. Use a disposable workbook and fake CSV data when preparing catalogue screenshots.

## Publish

Submit the contents of `plugin/` to the [ONLYOFFICE Plugin Marketplace](https://api.onlyoffice.com/docs/plugins/development-workflow/publishing/submit-to-marketplace/) from a fork of `ONLYOFFICE/onlyoffice.github.io`. Keep the folder name and the entry in `store/config.json` consistent. Update `plugin/CHANGELOG.md` and the manifest version for each release. Before submitting, install from the fork’s test catalogue and verify a CSV refresh with sample data. The catalogue installation and a privately hosted installation may load the panel from different origins.

Check out your publication branch in the Marketplace fork, then run these commands from this repository:

```sh
./scripts/sync-marketplace.sh --dry-run
./scripts/sync-marketplace.sh
git -C /opt/onlyoffice.github.io status --short -- sdkjs-plugins/content/esup-csv-tracking
git -C /opt/onlyoffice.github.io diff -- sdkjs-plugins/content/esup-csv-tracking
```

The script uses `rsync` to copy the contents of `plugin/` into the existing `sdkjs-plugins/content/esup-csv-tracking/` directory. Set `MARKETPLACE_REPO` to use a different local checkout. The dry run lists proposed changes. Remove obsolete files in the fork when a release deletes them, then review, commit, and push the changes from the fork.

## License

CSV Tracking is maintained by the [ESUP-Portail consortium](https://www.esup-portail.org/) and licensed under [AGPL-3.0-only](LICENSE).
