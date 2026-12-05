# Pelagic Animation Studio

**Proprietary software. All rights reserved.** This source distribution does not
grant an open-source license. See [PROPRIETARY.md](PROPRIETARY.md).

Pelagic is an SVG animation studio with a local automatic documentary workflow.
It uses plain HTML, CSS and JavaScript modules, Node.js tools, and a Python
standard-library server. It has no installed third-party package dependencies.

## Run

From this directory, with Node.js, npm and Python 3 available:

```sh
npm start
```

Open `http://127.0.0.1:8080` in a browser. The server binds to localhost and serves
only the explicitly listed application assets. To select another port:

```sh
npm start -- --port 8081
```

## Automatic documentary production

Open **Auto Documentary**, paste a Persian or English underwater script, and
press **Start Production**. Local rules split narration into shots, estimate
timing, reuse consistent SVG designs, and create independent character joints,
environmental motion, camera movements, transitions and subtitle cues.

The current automatic asset vocabulary covers underwater reefs, generic fish
and divers, with limits of 50 shots and an estimated 180 seconds. It does not
generate arbitrary subjects, perform factual research, or synthesize narration.
Recognized unsupported subjects produce an explicit error.

The generated production stays separate from the open editor project. Use its
project JSON download to preserve it. Browser data is not automatically saved to
disk. Failed or cancelled reruns retain the last completed production.

The editor also supports manual scene and layer editing, articulated rigs,
camera keys, parallax, transitions, reusable assets, validated project imports,
local audio preview and subtitle downloads. Audio recordings must be retained
and relinked separately after loading a saved project.

## SVG frame export

Write and verify a complete sequence using a new output directory:

```sh
npm run produce -- samples/underwater-bilingual.txt --out out/example-documentary
npm run verify:production -- out/example-documentary
npm run capabilities
```

Relative `--out` paths are resolved once against the repository root, regardless
of the working directory. Missing parent directories are created automatically;
the producer refuses an existing output directory. It writes actual 1920 x 1080 SVG frames
on a 30 FPS schedule, project and shot metadata, subtitle files, a SHA-256 frame
ledger, and a manifest that distinguishes completed, failed and cancelled jobs.
The verifier checks each frame's integrity, XML, dimensions and timestamps.

**MP4 export is not implemented or verified in this distribution.** No Remotion
adapter or external generation provider is connected. Installing rendering
tools alone does not enable MP4 output. Preview callbacks do not certify a
displayed or encoded 30 FPS video. Audio cues without recordings are silent.

## Tests

```sh
npm test
```

The suite uses the Node.js test runner and Python standard library. Some tests
exercise a localhost server and create temporary output. No package installation
or external provider request is needed.

The optional native-browser runner is available with `npm run test:android`.
It records local browser/device diagnostics under `reports`, which is excluded
from publication. Automated DOM tests do not certify browser painting, Persian
glyph shaping, physical touch or sustained playback smoothness.

## Distribution contents

`PUBLICATION_ALLOWLIST.json` records the exact source files selected for this
copy. Original Git history, backups, raw diagnostic reports, personal projects,
generated media, environment files and credentials are excluded. Release-specific
documentation, ownership metadata and ignore rules are included separately.

`PUBLICATION_MANIFEST.json` lists the distributed payload and hashes.
`PUBLICATION_SECURITY_SCAN.json` records the final release scan and original
project preservation checks. These release records contain no source-device
paths or credential values. Future local projects, credentials, recordings and
generated outputs must remain outside the distributed source set.
