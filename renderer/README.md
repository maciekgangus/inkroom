# Renderer (R-115, R-142, ADR 0029, ADR 0046)

Renders a recorded lesson to an MP4 in the background: a headless Chromium opens the app's render
page (`/b/<board>/r/<recording>?render=1`), which draws the frames with the replay engine and
encodes them as H.264 (WebCodecs, in the page); the chunks go to ffmpeg together with the sound.

The voices of participants (`voices` in the player index, R-116) are fetched too, delayed to their
offsets and mixed with the lesson's own sound.

Only frames whose picture changed are encoded, plus one every two seconds (R-165, ADR 0061); the
chunks leave the page as an IVF stream, which carries their times, so the video has a variable frame
rate. The page and the worker must be of the same version.

The worker also **cleans the sound** of a recording before its videos (R-164, ADR 0060, `sound.mjs`):
DeepFilterNet (`$DEEP_FILTER`, default `deep-filter`, in the image), voice filters and one loudness
with ffmpeg. The job has `quality: "audio"` and sends back an M4A. Its test runs in the image:
`docker run --rm -v "$PWD/renderer:/t:ro" --entrypoint node <image> --test /t/sound.test.mjs`.

It runs in two ways: on one recording from the command line (below), or as the **worker** of the
app, which takes recordings from the app's queue one at a time, renders each and sends the video to
the store (stage 2 of ADR 0029). The container and the rendering during the recording come later.

```sh
RENDER_TOKEN=<the app's RENDER_TOKEN> node render.mjs --worker \
     --base http://app:8080 --jobs http://app:8081   # the app's address and its job port (RENDER_ADDR)
```

Each job from the app names its size and bit rate (`size`, `bitrate` in the answer to
`POST /render/claim`): 1920×1080 up to 6 Mb/s for every recording, 2560×1440 up to 7 Mb/s for the
2K video an owner asks for (R-142, ADR 0046; such a job also has `quality: "2k"`, and the worker adds
`?quality=2k` to its reports). The app hands out the default videos before the 2K ones. The page
picks the H.264 level the size needs (Baseline 4.0 for 1080p, 5.0 for 2K).

The app turns the queue on when it has `RENDER_TOKEN`, and serves the job port on `RENDER_ADDR`
(default `127.0.0.1:8081`, not published). The worker polls every `RENDER_POLL_SECONDS` (10) and
keeps its temporary files under `RENDER_TMP`. Chromium runs as `channel: "chromium"` (new headless):
the default headless shell ignores the flag that makes the app's http address a secure context, and
WebCodecs needs one.

```sh
cd renderer && npm install            # Playwright; its Chromium: npx playwright install chromium
node render.mjs --base http://localhost:8099 --board <id> --rec <id> --out lesson.mp4 \
     [--seconds 30] [--size 1920x1080] [--fps 30] [--bitrate 6000000]
```

ffmpeg is run as `$FFMPEG` (default `ffmpeg`). Without ffmpeg installed, use a container:
`FFMPEG="docker run --rm -i -v <tmp>:/w jrottenberg/ffmpeg:6.1-alpine" FFMPEG_DIR=/w node render.mjs ... --tmp <tmp>`.

Measured 2026-12-02 on the same VM (busy with other work, load 15–18), two lessons of 76 s, size of
the MP4 and time to render (ADR 0046 has the bit rates):

| Lesson | 720p, 3 Mb/s | 1080p, 6 Mb/s | 2K |
|---|---|---|---|
| handwriting, the view stands still | 2.8 MB, 53 s | 3.1 MB, 44 s | 3.9 MB, 77 s (10 Mb/s) |
| the view pans and zooms all the time | 17.5 MB, 47 s | 32.9 MB, 75 s | 53.3 MB, 111 s (10 Mb/s) |

The same panning lesson as a 2K job from the queue, at the 7 Mb/s it now has: 40.2 MB, 194 s (load 18).

Earlier, on a VM with 4 vCPU, 720p, 30 fps, 2 Mb/s (since then 3 Mb/s, variable) (ADR 0029): a 16 s lesson on a simple board
renders in 2 s (8 times faster than real time). The first 20 minutes of a synthetic, very dense hour
(4000 strokes, 305 thousand events, the view and a cursor moving all the time, so no frame repeats)
took 13 minutes (1.5 times real time), used 1.5 cores on average (2 at most) and up to 2.1 GB
(all Chromium processes, with the whole hour's log loaded), and made 292 MB of video.
