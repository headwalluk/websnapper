# HTTP API

For API consumers: the routes, their parameters and every response websnapper can give.

All routes are `GET`. Every response carries `Cache-Control: no-store`.

## Authentication

In `token` mode (the default), `/v1/*` routes need a bearer token minted with
`websnapper key create`:

```
Authorization: Bearer wsk_…
```

In `open` mode no header is needed. `/health` never needs one.

## `GET /v1/snapshot`

Renders a page and returns the image.

| Parameter | Values | Default |
|---|---|---|
| `url` | absolute `http` or `https` URL, percent-encoded | required |
| `viewport` | a preset slug from `/v1/viewports` (only presets within the server's size limits are offered) | `desktop`, unless `width` is given |
| `width` | CSS pixels, 1 to the configured maximum | from the preset |
| `height` | CSS pixels, 1 to the configured maximum | from the preset |
| `full` | `1` to capture the full rendered height, `0` for the viewport only | `0` |
| `format` | `png`, `jpeg` or `webp` | the server's default (PNG unless changed) |
| `quality` | 1 to 100, `jpeg` and `webp` only | the server's default (80 unless changed) |
| `wait` | `load` (the load event) or `networkidle` (no more than 2 connections for 500 ms) | `load` |
| `delay_ms` | extra wait after the page is ready, up to the configured maximum | `0` |
| `color_scheme` | `light` or `dark`: the page sees that `prefers-color-scheme` | none: the browser's default, which pages treat as light |

Rules:

- Give `viewport`, or `width` with `height`, or `width` with `full=1`. Not both kinds
- `full=1` also works with a preset: the preset's width, the page's full height
- Device presets (`iphone-11`, `ipad-pro`, `pixel-5`, …) set the device's user agent, touch
  and pixel ratio, so `iphone-11` returns an 828×1656 image (414×828 at 2×)
- Full-page captures are cut off at the server's maximum height
- A preset larger than the server's width or height limit is refused with 400, as is a bare URL
  when the default `desktop` preset (1920×1080) is over the limit
- `color_scheme` changes only what the page's CSS and scripts see through `prefers-color-scheme`.
  A site with no dark styles renders the same either way
- Unknown or repeated parameters are refused with 400

Examples:

```
/v1/snapshot?url=https%3A%2F%2Fexample.com%2F
/v1/snapshot?url=https%3A%2F%2Fexample.com%2F&viewport=iphone-11&format=webp
/v1/snapshot?url=https%3A%2F%2Fexample.com%2F&width=1280&full=1
/v1/snapshot?url=https%3A%2F%2Fexample.com%2F&viewport=iphone-11&color_scheme=dark
/v1/snapshot?url=https%3A%2F%2Fexample.com%2F&width=1024&height=768&format=jpeg&quality=70
```

### Success

`200` with the image as the body, `Content-Type` `image/png`, `image/jpeg` or `image/webp`, and:

| Header | Meaning |
|---|---|
| `X-Websnapper-Final-Url` | the URL of the page in the picture, after redirects and any navigation the page made itself |
| `X-Websnapper-Upstream-Status` | the status the target answered with |
| `X-Websnapper-Render-Ms` | time spent waiting for a slot and rendering |

## `GET /v1/viewports`

JSON: `{ "viewports": [ { "slug", "label", "width", "height", "deviceScaleFactor", "isMobile", "hasTouch", "isLandscape", "userAgent" } ] }`,
listing the presets that fit the server's `WEBSNAPPER_MAX_WIDTH_PX` and `WEBSNAPPER_MAX_HEIGHT_PX`.

## `GET /v1/share-preview`

Checks a page's social share metadata (OpenGraph and Twitter Card tags) and its share image, and
reports what Facebook, WhatsApp and X would show. Returns JSON.

The page and the image are fetched with plain HTTP, the way the platforms' crawlers fetch them:
no JavaScript runs, so tags a script adds are not seen, just as the crawlers don't see them.
Chromium is not involved.

| Parameter | Values | Default |
|---|---|---|
| `url` | absolute `http` or `https` URL, percent-encoded | required |
| `ua` | `websnapper`, `facebookexternalhit`, `twitterbot`, `linkedinbot`, `slackbot` or `whatsapp`: the user agent the page and image are fetched with | `websnapper` |

```
/v1/share-preview?url=https%3A%2F%2Fexample.com%2F
/v1/share-preview?url=https%3A%2F%2Fexample.com%2F&ua=facebookexternalhit
```

How the fetch works:

- Redirects are followed by websnapper, at most 5. The URL policy applies to every hop and to the
  image. With `WEBSNAPPER_SHARE_BLOCK_PRIVATE_ADDRESSES` (the default), a host resolving to a
  private, loopback or reserved address is refused with 403 `url_blocked`, and the connection
  goes to the address that was checked
- The first 1 MB of the page is read (what Facebook reads) and the first 10 MB of the image
- `ua` changes only the `User-Agent` header. Sites that verify crawlers by IP address or reverse
  DNS still see websnapper's address, so a refusal while emulating a crawler doesn't prove the
  real crawler is refused. A site that trusts or bans websnapper's address answers it differently
  from the real crawlers too

### Success

`200`, `Content-Type: application/json`. A page whose tags are wrong is still a success: the
problems are in `checks`. An image that can't be fetched or used is a finding, not an error.

```json
{
  "url": "https://example.com/",
  "final_url": "https://www.example.com/",
  "fetched_as": "websnapper",
  "user_agent": "websnapper/1.1.0 (+https://github.com/headwalluk/websnapper)",
  "redirects": [ { "url": "https://example.com/", "status": 301 } ],
  "status": 200,
  "timing_ms": 412,
  "content_type": "text/html; charset=utf-8",
  "tags": { "og:title": ["Example"], "twitter:card": ["summary_large_image"] },
  "fallbacks": { "title": "Example", "description": "…", "canonical": "https://www.example.com/" },
  "image": { "url": "https://www.example.com/card.png", "from": "og:image", "status": 200,
             "content_type": "image/png", "format": "png", "width": 1200, "height": 630,
             "animated": false, "bytes": 184233, "error": null },
  "checks": [
    { "id": "og-description", "group": "core", "level": "warning", "message": "No og:description." },
    { "id": "image-file-size", "group": "image", "level": "pass", "message": "180 KB is within the limit.",
      "platforms": ["facebook", "whatsapp", "x"] }
  ],
  "platforms": {
    "facebook": { "label": "Facebook", "title": "Example", "title_from": "og:title",
                  "description": "…", "description_from": "description",
                  "image_url": "https://www.example.com/card.png", "image_from": "og:image",
                  "card": "large", "reason": null,
                  "crop": { "ratio": 1.91, "axis": "height", "percent": 0.3 }, "notes": ["…"],
                  "verified_on": "2026-12-13", "verified_by": "real shares" }
  },
  "summary": { "errors": 0, "warnings": 1, "infos": 0, "passes": 24 },
  "egress": "Fetched from the websnapper host. …"
}
```

- `tags` lists every value of each `og:*`, `twitter:*`, `fb:*` and `article:*` tag (and the meta
  description) in document order, so duplicates show
- `image` is the `og:image` (or `twitter:image` when there is no `og:image`); `null` when neither
  is set. Its `format` is judged from the bytes, not the extension or `Content-Type`
- `platforms.<id>.card` is `large`, `small` or `none`, with `reason` saying why when it isn't the
  plain large card. `crop` is how much of the image that card's ratio cuts off, and from which edge.
  WhatsApp keeps the image's own shape from 1:1 to 4:1 and crops only outside that.
  `*_from` names the tag each value came from (`<title>` and `description` are the HTML fallbacks)
- `platforms` holds `facebook`, `whatsapp` and `x`. More may be added, so ignore keys you don't
  know. `verified_on` dates a platform's figures, and `verified_by` says what they were checked
  against: `real shares`, or only the platform's `documentation`. X's are from its documentation,
  which predates its current layout. Each figure and its source is in `src/share/platforms/`

### Checks

Each check has a stable `id`, a `group` and a `level`: `error` (the share will be broken or
missing), `warning` (it will look wrong or may fail), `info` or `pass`. Checks that differ by
platform carry `platforms`: each platform with a finding gets its own entry, and the platforms
that pass share one. A check that doesn't apply (no image, a non-HTML page) is left out.

| `id` | Group | Reports |
|---|---|---|
| `page-https` | fetch | The final page is plain HTTP (warning) |
| `page-redirects` | fetch | Redirects before the page: info for 1–2, warning above 2. `value` is the chain |
| `page-html` | fetch | The page isn't served as HTML (error); no tag checks run |
| `page-speed` | fetch | The page took over 3 s (warning) |
| `page-size` | fetch | The last social tag sits beyond what a platform's crawler reads (error, per platform), or the page was cut at 1 MB (info) |
| `og-title` | core | No `og:title` (error); `value` is the `<title>` fallback |
| `title-length` | core | The title is longer than a platform's documented limit (warning, per platform) |
| `og-description` | core | No `og:description` (warning) |
| `description-length` | core | The description is longer than a platform's documented limit (warning, per platform) |
| `og-image` | core | No `og:image` (error) |
| `og-url` | core | `og:url` missing, not absolute, or different from `<link rel="canonical">` (warning) |
| `og-type` | core | No `og:type` (warning) |
| `og-site-name` | core | No `og:site_name` (warning) |
| `og-image-dimensions` | core | No `og:image:width` and `og:image:height` (warning) |
| `og-image-alt` | core | No `og:image:alt` (info) |
| `duplicate-tags` | core | A single-value tag repeated with different values (warning) or the same value (info) |
| `property-attribute` | core | `og:*` tags written with `name=` instead of `property=` (warning) |
| `tags-in-head` | core | Tags outside `<head>` (warning) |
| `image-url` | core | `og:image` relative (error) or protocol-relative (warning) |
| `text-encoding` | core | Double-encoded entities or HTML markup in titles and descriptions (warning) |
| `twitter-card` | twitter | No `twitter:card`, or an unknown value (warning) |
| `twitter-image` | twitter | `twitter:image` differs from `og:image` (info); only `og:image` is fetched |
| `image-fetch` | image | The image couldn't be fetched, was refused by policy, or answered 4xx/5xx (error) |
| `image-type` | image | Not a recognised image (error), or `Content-Type` disagrees with the bytes (warning) |
| `image-format` | image | A platform rejects the format (error), doesn't document it (warning), or shows only the first frame of an animation (info). Per platform |
| `image-minimum` | image | Below a platform's minimum, so no image is shown (error, per platform) |
| `image-maximum` | image | Over a platform's largest accepted size (warning, per platform) |
| `image-recommended` | image | Below the recommended size, only a small thumbnail, or more than 5% cropped by the card's ratio (warning, per platform) |
| `image-file-size` | image | Over a platform's file-size limit (error, per platform). Over 10 MB is an error for all |
| `image-declared-size` | image | `og:image:width`/`height` don't match the image (warning) |
| `image-mixed-content` | image | A plain-HTTP image on an HTTPS page (warning) |

### Checking only some platforms

Every check runs for every platform, and `summary` counts them all. To judge only WhatsApp and
Facebook, say, for a new blog post:

1. Read `platforms.whatsapp` and `platforms.facebook`: `card` should be `large` on both. If it
   isn't, `reason` says why. `title`, `description` and `image_url` are what each one uses
2. Take the `checks` with level `error` or `warning`. Keep those with no `platforms` (they concern
   the page as a whole) and those naming a platform you care about. Skip the `twitter` group,
   which only concerns X

With `jq`:

```
curl -sS -G -H "Authorization: Bearer wsk_…" \
  --data-urlencode "url=https://example.com/blog/new-post/" \
  "http://127.0.0.1:8490/v1/share-preview" \
| jq '["facebook", "whatsapp"] as $wanted | {
    cards: (.platforms | with_entries(select(.key | IN($wanted[])))
      | map_values({card, reason, title, description, image_url, crop})),
    problems: [.checks[]
      | select(.level == "error" or .level == "warning")
      | select(.group != "twitter")
      | select(.platforms == null or any(.platforms[]; IN($wanted[])))
      | {id, level, message, value}]
  }'
```

How to read the result:

- An `error` needs fixing before sharing. A `warning` is often acceptable: many good descriptions
  run past the 80 characters WhatsApp suggests, and a 16:9 image loses about 7% of its height on
  Facebook
- The page must be public. A draft or a page behind a login can't be checked, and the platforms
  couldn't read it either
- The report shows the page as it is now. A platform that has already seen the URL may show an
  older, cached preview; Facebook's is refreshed with its Sharing Debugger
- A failed request has `error` and `message` instead of the report, so check the HTTP status first

### Share-preview errors

Errors on this route use the usual statuses and `X-Websnapper-Error` header, with a JSON body
instead of HTML:

```json
{ "error": "upstream_error", "message": "Target returned 404 Not Found." }
```

The page answering 4xx or 5xx is a 502 `upstream_error` with `X-Websnapper-Upstream-Status`. When
`ua` names a crawler and the page answers 401, 403 or 429, the message says it was refused when
sent as that crawler from a non-platform address. A page that doesn't answer within
`WEBSNAPPER_SHARE_FETCH_TIMEOUT_MS`, or a check that runs past `WEBSNAPPER_SHARE_TIMEOUT_MS`, is a
504 `upstream_timeout`.

## `GET /health`

`200 ok` when Chromium is running. Otherwise `503` with the plain-text body `starting` and
`X-Websnapper-Error: unavailable`, so a client can tell it from a proxy's own 502 or 503 when
websnapper is down. No authentication. Still subject to rate limits and bans unless the
caller's address is exempt.

## Errors

A failed request **never** returns an image. `/v1/share-preview` returns its errors as JSON
([see above](#share-preview-errors)); every other route returns a short HTML page:

```html
<!doctype html>
<title>502 Bad Gateway</title>
<h1>502 Bad Gateway</h1>
<p>Target returned 404 Not Found.</p>
```

with `Content-Type: text/html; charset=utf-8` and an `X-Websnapper-Error` header holding a
stable code. Scripts should branch on the status or that header, never on the message text.

| Status | `X-Websnapper-Error` | When |
|---|---|---|
| 400 | `invalid_request` | a parameter is missing, unknown, repeated or out of range (every problem is listed) |
| 401 | `unauthorised` | token mode, and the bearer token is missing, unknown or revoked. Sent with `WWW-Authenticate: Bearer` |
| 403 | `url_blocked` | the URL policy refuses the target, or the target redirected somewhere it refuses |
| 404 | `not_found` | no such route |
| 405 | `method_not_allowed` | anything but `GET`. Sent with `Allow: GET` |
| 429 | `rate_limited` | too many requests, or the address is temporarily banned. Sent with `Retry-After`. A request refused by a ban doesn't count towards another |
| 500 | `internal_error` | something unexpected; details are in the server log |
| 502 | `upstream_error` | the target answered 4xx/5xx (status in `X-Websnapper-Upstream-Status`), could not be reached (DNS, connection, TLS), kept navigating while its snapshot was taken, or redirected more than 5 times (share preview) |
| 503 | `unavailable` | every browser slot is busy and the queue is full, or the wait for a slot timed out. Sent with `Retry-After`. From `/health`: the browser isn't running yet, with a plain-text body and no `Retry-After` |
| 504 | `upstream_timeout` | the target didn't finish loading in time, or a share-preview check ran out of time |

A target's own error status is reported as 502, not passed through, so a target's 401 or 429
can't be mistaken for websnapper's own.

### Bans

Requests that fail with 400, 401, 403, 404, 405 or 429 count as strikes against the client
address. Too many inside the window bans the address for a while (see
[configuration](configuration.md#rate-limiting-and-bans)); every request from it then gets 429
until the ban expires.
