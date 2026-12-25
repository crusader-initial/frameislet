# FrameIslet

[简体中文](README.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)

FrameIslet is a local-first workspace for storyboards and AI video, with an optional intranet team mode. It runs on your computer. You can explore a practice board, cut clips and export offline. Video rendering supports H3 Ref2VA, WaveSpeed, LTX-2.5, HappyWan, Seedance via Xiaoyunque credits or Volcengine Ark, Hailuo 2.3, SiliconFlow-hosted H3 and compatible third-party video gateways. Optional text-to-image generation uses a separate Images JSON endpoint.

For self-hosted LTX-2.5 with Licon MSR V2, add a ComfyUI connection in the video model picker. Use a base URL reachable by the FrameIslet server. The integration supports up to four subjects, one background, two optional voice references and 480p or 960p output. See the [adapter guide](docs/ADAPTERS.md).

## Video connections and personal accounts (1.26.1)

Choose **Edit** next to a model to update an existing connection. Admins manage team connections. Members can edit their own accounts. Self-hosted H3 and LTX appear together. A self-hosted startup connection with no explicit sharing preference stays available to all members when the default changes, including on upgraded teams.

Open the model picker on the top bar or a shot and choose **My accounts**. Select a provider, name the account, enter its key and choose **Preview models**. **Connect & sync** saves the supported models together. Return to the picker to choose one. Connecting an account keeps your current selection and starts no render.

Xiaoyunque, Alibaba Cloud Model Studio, Volcengine Ark, SiliconFlow and WaveSpeed return live lists. FrameIslet shows only supported models. Hailuo and LTX Cloud use built-in presets without checking the key online. Listed models may still require access or credits. See the [provider guide](docs/ADAPTERS.md#english-quick-start).

Team members and admins can each connect multiple accounts. A personal key works only in its owner's workspace. Sharing a board grants no permission to use that key. Existing shared connections remain available.

## Xiaoyunque credits and video usage (1.23)

Keep H3 as the default for local previews and choose Xiaoyunque for another take on the same shot. FrameIslet uses the HTTP protocol of the [official CLI](https://github.com/Pippit-dev/cli) (`@pippit-dev/cli` 1.0.58). The server needs neither a CLI installation nor a browser session.

1. Get an [Access Key](https://www.xiaoyunque.com/cli), open **My accounts** and choose Xiaoyunque.
2. Enter the key. To use team credits, click **Find team spaces** and choose an authorized space. Preview the models and balance, connect the account and confirm your choice in the picker. Add another account to bill a different space.
3. Review the billing space, task count and media before submitting. You can submit text alone or upload local images, video and audio as references. A single image is a reference.

FrameIslet offers 4–15 second presets for Seedance 2.0, Fast, Mini, Mini Lite and 2.5 at 720p. Standard 2.0 and 2.5 also offer 1080p. Use up to 9 images, 3 videos and 3 audio clips within a combined limit of 12 references and 32 MiB. Model access and supported options depend on Xiaoyunque.

For shared billing, an admin can use **Team settings** to configure an authorized Xiaoyunque team space and enable **Offer this model to team members**. The [model list](https://github.com/Pippit-dev/cli/blob/main/skills/xyq-nest-skill/commands/model.md) reflects the key owner’s account. Xiaoyunque checks team permissions separately.

A warning appears below 100 credits. Each job checks the balance before upload and stops if it is unavailable or depleted. There is no advance quote. A positive balance may still fall short. Verify discounts and bonus credits on the provider statement.

Open **History → Video usage** for self-hosted job counts, estimated costs for successful jobs with known rates and Xiaoyunque credits. After a job ends, FrameIslet matches the thread and run IDs to the provider statement. Charges, holds and returns appear separately. Use **Sync bill** on the original job if the entry arrives late. This never resubmits the render.

## Mixed references and server storage

Add HappyWan using a Model Studio workspace ID, region and API key. For Seedance 2.0 via Volcengine Ark, use an Ark API key and link reference videos to Ark asset IDs or public HTTPS URLs in the shot context. HappyWan can also upload local clips temporarily in Beijing and Singapore. Open render settings to choose a supported resolution and check the estimated price. Verify each destination before sending media. See the [provider guide](docs/ADAPTERS.md).

Open **Media storage** or **Team workspace → Queue & usage** to check the free space on the server's data volume. The app shows warnings at 5 GiB and 1 GiB. Personal media quotas are tracked separately.

## Per-shot models

The top bar sets your workspace default. Open the model picker on a video card to pin a specific connection or return to the workspace default. The picker checks input compatibility before rendering and highlights changes in reference roles. Use **Adapt copy** to select references, adjust the prompt and create a separate trial shot. The original shot and its takes are preserved.

Batches can mix models. Check the model and cost per shot and confirm each external destination before the batch starts. Trials use the source shot’s connection. A missing profile blocks submission. Portable projects and templates preserve modes and role assignments but omit local connection IDs. When importing, check the workspace default before rendering.

Self-hosted profiles can restrict the supported inputs, durations, aspect ratios and modes. The server enforces these limits together with protocol and service limits. Generic reference roles are expressed in the outgoing prompt. Dedicated frame and voice slots are used where available.

## Dialogue and video models

Open the model picker and select **My accounts**. One [WaveSpeed key](https://wavespeed.ai/accesskey) can add all four InfiniteTalk Fast and LongCat Avatar 1.6 presets. A separate [LTX key](https://console.ltx.io/) adds LTX-2.5 Fast audio-to-video and image-to-video. Return to the picker after saving to choose a model. The existing default stays in place. Multi uses one image and two audio clips. The left person speaks first, then the right. Verify the estimated charge and destination before rendering.

Use **Manage** in personal mode or **Team settings** as an admin for shared connections and compatible gateways. Team admins can offer individual connections to members while retaining the original default. Each member can follow that default or select a model for their own workspace. Checking settings never starts a render. A render may send media outside your network and incur charges. See [provider limits](docs/ADAPTERS.md).

## Updating an existing offline team server

If you use the official Linux amd64 1.18.0 image, fetch and check out the v1.26.1 tag once it is released. Run `bash scripts/update.sh --check` from the repository root. Schedule downtime and wait for jobs and transfers to finish before running `bash scripts/update.sh`. The updater verifies the download, backs up the team volume, preserves Compose overrides and checks health. Automatic rollback stops if the new service may have changed the data. See [recovery and offline instructions](docs/UPGRADE.md).

## Import center (1.19)

Open your canvas menu → **Import center** to preview native projects, a CSV with local files, or a portable manifest ZIP. Match shot codes, reconnect missing files and review warnings before creating a private copy. Imports verify existing media and resume interrupted chunks. Admins can set per-account media quotas. A companion Chrome extension assists with visible Xiaoyunque and LibTV card content. Restricted media, hidden layers and missing links can require manual input. See the [format guide](docs/IMPORT.md) and [extension guide](extensions/frameislet-import/README.md). Run `npm run import:kit` to build the portable converter for existing 1.18 installations. The pinned 1.18 Docker download does not include the new center. Use the current source or the [offline upgrade](docs/UPGRADE.md).

## Team mode

On Linux x86_64 with Docker Compose v2, run `bash scripts/team-offline.sh --check` from the v1.18.0 checkout to download the pinned GitHub Release, verify its SHA-256 checksum and test your setup. Then run `bash scripts/team-offline.sh` to start the team server. The bundle works without Docker Hub.

For a source build, use one server process and a persistent Docker volume. Copy `.env.team.example` to `.env.team` and set the exact browser origin, the model endpoint reachable from the container and the host binding. Configure HTTPS using [this reverse proxy example](docs/nginx.team.conf). Run `bash scripts/team-start.sh` and enter the first admin password privately. See the [deployment guide](docs/TEAM.md) for configuration and backups. The regular Compose file still runs the personal edition. For native Node.js deployment, set `FRAMEISLET_BIND`, `PORT` and `H3_DATA` in `.env.team` and run `bash scripts/team-node.sh` after a production build.

For fresh team deployments, `scripts/team-node.sh` and `compose.team.yaml` offer H3 by default and add a shared LTX-2.5 · MSR V2 connection. With no existing `.h3-settings.json`, `FRAMEISLET_LTX_URL` defaults to `http://127.0.0.1:18188` for native Node.js or `http://model-host:18188` for Docker. Set the actual ComfyUI gateway root in `.env.team` or use `FRAMEISLET_LTX_URL=` to skip LTX. Existing settings are preserved. Check both endpoints before use.

Admins can manage accounts, revoke sessions and configure shared providers. Each account has its own workspace and may grant view or edit access to a project. Editors may update the canvas and upload references. The owner handles generation. Save conflicts require review. Jobs rotate between users with one slot by default. Usage measures tracked slot time, including transfers and polling. Account sessions expire after twelve hours or a server restart. Keep a single application instance per data volume.

## Trial matrix

Use the dice on a shot to preflight 2–24 candidates from up to four complete prompts, four alternatives for one image slot and six seeds. Two prompts and three seeds produce six tasks and 30 seconds of video at five seconds each. Review the list before submitting. More than six tasks or any previously rendered inputs need extra confirmation.

Wait and inference estimates use medians from up to 30 similar jobs on the same service and model. Each metric needs at least three usable observations. Transmission, queuing and parallel jobs can change actual wait times. Compare any two candidates in sync. Adopting a take and seed preserves the current prompt and links. Archives preserve anonymous groups of completed candidates without restarting jobs.

## Asset usage across projects

From Project assets, open Across projects. Select a source version and file to find shots referencing the same local asset ID. Select the destination, check individual shots and review before confirming. Approved shots and references following upstream renders are read-only. References following image cards become fixed files.

Each affected canvas gets its own snapshot. Restore it from that canvas if needed. Source cards, prompts, renders and version history are preserved. Renders only start when requested separately.

## Storyboard

Open Production → Storyboard to edit and sort shots, batch edit prompts or start a preflight. Applying edits updates the canvas and can be undone. Sorting the view leaves the timeline intact until you apply the order.

Export the checked rows or the filtered list as UTF-8 CSV. Check dialogue and prompts before sharing. Preserve ID and baseline columns to detect stale rows. Leave both blank and specify a code or title to add a shot. Removing rows never deletes shots. Preview up to 1,000 rows and 4 MiB per import. No automatic renders.

## Shot order, queue recovery and transfer

Reordering a cut preserves the slots of muted shots and trials. Groups can include the matching output or generator. Check the server before ending local tracking of an uncertain request without a remote ID. This action leaves any remote task alone. Gateways without a model list can use protocol defaults. Check your own names and prompts before sharing a project.

## Editing and recovery safeguards

With several render cards selected, Cmd or Ctrl + Enter opens batch preflight. A save conflict stays visible until resolved. Saving a copy preserves completed takes and leaves running jobs with the original project. Review any changes to the export selection. Restore missing media before applying a snapshot. Keep backups of damaged records listed at startup.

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
2. Select a generator and press Enter. Inspect its numbered inputs, or type @ to insert a saved character or location. The library is shared by boards in your workspace. To replace a file, check the affected shots before confirming.
3. Add notes and mark a take as final. New renders become candidates until you explicitly replace the final. Upstream finals continue to feed dependent shots.
4. Search with Ctrl or Cmd + K. In Review, filter by status or dialogue and preflight matching shots. Confirming a render sends the selected inputs to your configured service.
5. In Timeline press E to edit the current shot. Esc returns to playback. Compare adjacent frames, loop a pair or set trim points. Choose a range, split and retime captions, preview the audio mix and export an MP4 or a ZIP with the same cut, SRT, styled ASS and a video-only 24 fps CMX 3600 EDL. Subtitles are separate. Relink source media in your editor. The browser remembers project preferences. Reselect temporary audio files after reload.

## Single-shot timing

Expand **Render activity** to see the latest status reply and the number of successful polls. Replies confirm that the status endpoint is reachable. If replies stop, the countdown disappears. Check the job ID in **History** before submitting again. A separate warning appears if replies continue but the job takes much longer than usual.

Estimates use up to 30 recent successful jobs from your own account matching the service, model, duration, steps, aspect ratio and number of references of each type. A countdown needs at least three measurements from the first running status to completion. The estimated total includes the current wait before processing and excludes download time. Smaller samples and older end-to-end times are shown for reference only.

Expand **Render time** in **History** for newly timed jobs. Polling affects the observed split between waiting, processing and saving. H3 may also report inference time, provider queue time, generation time and peak VRAM. These timings overlap. Peak VRAM cannot tell you the current free memory across all GPUs.

## Connections and privacy

Open the model menu to test a connection before activating it. Each saved video connection specifies a protocol and base URL. Tests vary by provider and never render a video. For the expected multipart fields see the [HTTP section](README.md#http-兼容范围).

The app stores projects, media, jobs and plain-text connection settings under the data directory. Personal provider keys are stored in the workspace file `.frameislet-video-accounts.json` in plain text with mode `0600`. Protect the directory and backups. Use HTTPS for remote access. Do not expose the service to the public internet. A project archive includes previous successful takes, original references, notes, captions and prompts. Export just an MP4 to share a cut without its project history.

Run `npm test` for local tests with simulated inference. Use `npm run release:check`, `npm run release:source` and `npm run release:verify` to package the public source allowlist.
