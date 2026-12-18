# FrameIslet

[简体中文](README.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)

FrameIslet is a local, single-user workspace for storyboards and AI video. It runs on your computer. You can explore a practice board, cut clips and export offline. Rendering requires a separate server that speaks the H3 Ref2VA HTTP protocol.

## Run locally

Install Node.js 22.12 or newer and FFmpeg with ffprobe and libx264. Run these commands from the extracted source directory.

```sh
npm ci
npm run build
npm start
```

Open [the local editor](http://127.0.0.1:4318). Press **?** and select **English · Beta**. This saves changes and reloads the page. Some tools and server messages are still in Chinese. The UI language does not change prompt text or the reference tokens that go to your model.

For a container, run `docker compose up --build -d` instead. It publishes port 4318 on loopback and uses a separate named volume for its own projects. Set `FRAMEISLET_MODEL_URL` to an endpoint reachable from the container. By default it uses `http://model-host:18802`. Use `docker compose down` to stop the app and keep its data.

## Make a first cut

1. Open the guide with **?** and create a practice board. Both shots use the same local sample with different in and out points.
2. Select a generator and press Enter. Inspect its numbered inputs, or type @ to insert a saved character or location. The library is shared by boards on this machine. To replace a file, check the affected shots before confirming.
3. Add notes and mark a take as final. New renders become candidates until you explicitly replace the final. Upstream finals continue to feed dependent shots.
4. Search with Ctrl or Cmd + K. In Review, filter by status or dialogue and preflight matching shots. Confirming a render sends the selected inputs to your configured service.
5. In Timeline press E to edit the current shot. Esc returns to playback. Compare adjacent frames, loop a pair or set trim points. Export an MP4 with optional audio, or download subtitles as SRT and edit decisions as a 24 fps CMX 3600 EDL. Relink source media in your editor.

## Connections and privacy

Open the model menu to test a connection before activating it. Each saved connection targets an H3-compatible base URL. Testing checks health and model discovery. It never renders a video. For the expected multipart fields see the [HTTP section](README.md#http-兼容范围).

The app stores projects, media, jobs and plain-text connection settings under the data directory. Keep that directory private. Do not expose the service to the public internet. A project archive includes previous successful takes, original references, notes, captions and prompts. Export just an MP4 to share a cut without its project history.

Run `npm test` for local tests with simulated inference. Use `npm run release:check`, `npm run release:source` and `npm run release:verify` to package the public source allowlist.
