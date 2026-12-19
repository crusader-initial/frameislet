# FrameIslet

[简体中文](README.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)

FrameIslet is a local, single-user workspace for storyboards and AI video. It runs on your computer. You can explore a practice board, cut clips and export offline. Video rendering requires an H3 Ref2VA service or a FrameIslet JSON gateway. Optional text-to-image generation uses a separate Images JSON endpoint.

## Video adapters and automated releases

Add a connection in Model connection. Use a built-in protocol directly or import a local JSON adapter to map job paths and fields. Adapters are declarative and cannot run code. Connection secrets and installed adapters stay on the server. Model constraints, when provided, are checked before upload. Older services use protocol defaults. See [adapter setup](docs/ADAPTERS.md#english-quick-start).

A GitHub Actions workflow builds, tests and checks the source archive. Pushing a matching version tag such as `v1.14.0` publishes the verified archive and its checksum.

## Subcanvases and reuse

- Select multiple cards and choose Subcanvas, or enter an existing group from its header. This single-level view keeps external connections intact. New cards join the group. Press Esc to return. Episode review and exports still use the project.
- Color labels work on single cards and selections. Search for the label text to locate cards. Each project keeps the last ten automatic pre-edit copies, at most one every 15 minutes. Named and recovery snapshots are separate.
- Choose a version of a recurring asset and set a default. Save full prompts or selected passages and preview them before insertion.
- Share the active media and instructions as a `.frameislet-template.zip` from Templates. Review titles, text and prompts before sharing. Import creates another template. For version history, export a project instead.

## Recovery and references

Restore a specific shot from a snapshot after reviewing the changes. A safety copy is created first. To keep another take as a separate experiment, branch from that version during review. Compare settings and use a wipe to inspect the pictures.

Open the reference list from a card's context menu to trace downstream shots and review that selection. Drop a new file on a media card to check the replacement before confirming.

## Production and revisions

Open **Production** from the project menu to check coverage, review missing shots and revisit timecoded notes. A duplicated shot starts as a trial. Trials and muted shots stay outside the episode, but you can bring them back or swap a trial into an existing slot. Links and approval states stay with each shot. In Timeline, **Approved only** exports just the finalized shots.

## From images to shots

Enable the image service in model settings and save its URL, model and optional key. Press **I**, describe an image and choose a size. The first image becomes active. Connect it to a new shot and generate a video. Further images are saved as candidates until you choose one. When a job is interrupted, check its status before starting another one. The app never retries an image request on reload. Project archives include all image versions and prompts.

See [integration guide and local mock](docs/ADAPTERS.md#english-quick-start) for supported payloads and a demo without GPU inference.

## Run locally

Install Node.js 22.12 or newer and FFmpeg with ffprobe and libx264. Run these commands from the extracted source directory.

```sh
npm ci
npm run build
npm start
```

Open [the local editor](http://127.0.0.1:4318). Press **?** and select **English · Beta**. This saves changes and reloads the page. Some tools and server messages are still in Chinese. The UI language does not change prompt text or the reference tokens that go to your model.

For a container, run `docker compose up --build -d` instead. It publishes port 4318 on loopback and uses a separate named volume for its own projects. Set `FRAMEISLET_MODEL_URL` to an endpoint reachable from the container. By default it uses `http://model-host:18802`. Use `docker compose down` to stop the app and keep its data.

## Review an episode

Open **Review desk** to filter shots and approve takes without leaving the editor. Render & next waits until the model acknowledges the job. Timeline order is saved in the project. If you used an older version, compare and optionally adopt the order saved in your browser. Imported V0 clips have no verified generation settings. The baseline tracks edits since import or your explicit confirmation.

## Make a first cut

1. Open the guide with **?** and create a practice board. Both shots use the same local sample with different in and out points.
2. Select a generator and press Enter. Inspect its numbered inputs, or type @ to insert a saved character or location. The library is shared by boards on this machine. To replace a file, check the affected shots before confirming.
3. Add notes and mark a take as final. New renders become candidates until you explicitly replace the final. Upstream finals continue to feed dependent shots.
4. Search with Ctrl or Cmd + K. In Review, filter by status or dialogue and preflight matching shots. Confirming a render sends the selected inputs to your configured service.
5. In Timeline press E to edit the current shot. Esc returns to playback. Compare adjacent frames, loop a pair or set trim points. Choose a range, split and retime captions, preview the audio mix and export an MP4 or a ZIP with the same cut, SRT, styled ASS and a video-only 24 fps CMX 3600 EDL. Subtitles are separate. Relink source media in your editor. The browser remembers project preferences. Reselect temporary audio files after reload.

## Connections and privacy

Open the model menu to test a connection before activating it. Each saved video connection specifies a protocol and base URL. Testing checks health and model discovery. It never renders a video. For the expected multipart fields see the [HTTP section](README.md#http-兼容范围).

The app stores projects, media, jobs and plain-text connection settings under the data directory. Keep that directory private. Do not expose the service to the public internet. A project archive includes previous successful takes, original references, notes, captions and prompts. Export just an MP4 to share a cut without its project history.

Run `npm test` for local tests with simulated inference. Use `npm run release:check`, `npm run release:source` and `npm run release:verify` to package the public source allowlist.
