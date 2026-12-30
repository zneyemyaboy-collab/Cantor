# Cantor Release Notes

> Plain-language English release notes for end users covering key additions, improvements, and fixes in each version. Keep this file in sync with `RELEASE_NOTES.md` whenever user-visible changes ship; the in-app "Version & Updates" modal loads it automatically for non-Chinese UI locales.

## Mobile chat composer

- Removed the strip of snow above the input field. Messages and photos now fade out just above the composer when you scroll back. The last line stays fully visible at the bottom.

## Loading conversations on mobile

- The morphing particle animation is back while a new conversation starts or earlier chats load. Reduce Motion shows a still dot pattern.
- Cached messages still appear immediately. Running indicators and thinking animations are unchanged.

## WeChat import

- Fixed imports that stopped when a short title on a nested chat card was misread. Cantor can now follow up to three nested cards in sequence and checks each against its preview. Manual capture can also bring WeChat forward on an idle desktop when another app covers it.
- Fixed missing attachments and failed imports when Cantor mistook a WPS file in a forwarded chat history for a photo. Cantor also checks the name and size of files with uncommon extensions.
- Fixed a stall at 26% after desktop WeChat had been idle. Progress now distinguishes switching conversations from checking the title. If the window stops responding, Cantor ends the capture and keeps your draft.
- Cantor checks whether attachments are already available to copy before starting a download. It also rechecks small text and message times in the same nested history window when a preview is unclear.

## Mobile notifications

- Removed the gray in-app notification banner. Your phone controls system banners. Notifications and unread indicators remain in the Cantor inbox.

## Starting conversations with images

- Send opens the editable conversation before attachment processing. For image-only attachments totaling up to 2 MiB after preparation, the first request carries both text and images. Larger files retain chunked uploads.
- The mobile app checks for a newer interface on returning to an idle home screen. Drafts, uploads, outstanding requests and open conversations keep the current page in place.

## Chat history on mobile

- “Show earlier messages” now sits between two fine wavy lines. Tap the text or either line to load earlier messages.

## Starting a conversation on mobile

- The first message appears in the conversation immediately. You can draft the next message while waiting for confirmation. Nothing else is sent automatically.
- Return to the list and reopen a pending conversation. Failed starts preserve both drafts, and reconnecting checks the existing receipt.
- The composer can load account routing information independently of quota and CLI checks.

## Mobile activity indicator

- A single satin ring marks running conversations in lists, folders, Focus, the creation screen and the chat header. The highlight stays in motion across list updates and navigation.
- Light and dark themes use separate palettes. Reduce Motion keeps the ring still. The thinking animation below the reply retains its own settings.

## New conversations on mobile

- Fixed a long wait after the computer had already created a conversation. If the original response is slow, the phone checks the same request and opens the confirmed conversation. If you return to the list first, you stay on your current screen.
- If the connection drops before confirmation, your draft stays available. Sending the same draft again checks the original request first to help prevent duplicates.

## Camera and new conversations

- In mobile app 1.2.1, tap + in either composer and choose Camera. A confirmed photo goes into the current draft and can be removed before sending. Gallery and Files remain available.
- Type as soon as the new conversation opens. The first message appears while attachments upload and the computer confirms the request. Your draft stays available if creation fails.

## Mobile conversations

- The bottom bar now has Conversations, +, and Import. Return to all conversations, start a new one, or import from WeChat.
- Tap the Cantor app icon at the top left to check the connection. Running and pending counters no longer occupy a header row.
- Expanded folders indent their conversations beside a subtle guide. A simple rotating ring marks active tasks and stays still with Reduce Motion.

## Simpler mobile home

- Removed the bottom bars and the Workbench and Results shortcuts in the conversation list and Focus mode. Tap + next to WeChat import to start a conversation or the top-left title to scroll to the top. Files and conversations are unchanged.
- A small double helix of particles marks active tasks. Reduce Motion keeps it still without stopping count updates.

## Home conversation icons

- Small status icons replace labels in rows, folders and counters. A pin means follow-up, a wrench flags a repair or failure, and an hourglass shows a queued task. Open the row menu for the full status.
- Tag-only follow-up notes no longer add a second line. The original note remains searchable and editable.

## File cards on mobile

- Files in replies now show a folded page in a familiar color. PDFs are red, Word documents blue, PowerPoint slides orange, and Excel sheets green. Tap the page or filename to preview, or the button on the right to download.

## Compact conversations and inline activity

- The phone list uses a single 46 px row for most conversations. Follow-up notes keep a second line and previews remain searchable.
- The current action and timer stay beside the latest content and scroll with the conversation, including short replies.
- A single text layer prevents overlapping labels when the action changes.

## Graphite and shorter conversation titles

- Choose from 24 accent colors, including the original six, or use a color picker or hex value. Open Appearance on your phone or use the palette button in the desktop sidebar.
- Slide across the running count on the phone to switch tasks. The bottom bar opens the workbench and results without changing your notification preferences. Weixin import is next to the connection status. The phone no longer offers AI team scheduling. Existing conversations and files are preserved.
- Select which of the six thinking animations rotate between turns. Activity labels transition in place. Reduce motion and optional seasonal accents are available in Appearance.
- New conversations get a short local title from the opening prompt. Manual titles take precedence. You can turn off automatic naming in the desktop update settings.

## Verifying forwarded Weixin chats

- Fixed a false window-switch error when an emoji in a nickname was missing from the card text. When titles render differently, Cantor checks the preview against the opened conversation before continuing.
- Plain text is copied from the individual messages where available. Attachments follow conversation order, including nested records. Missing or unfinished originals leave the draft intact.
- Mobile and desktop now share the same transcript parser. Symbol-only names, video durations and overlapping sender labels are handled more consistently.

## Faster Weixin imports

- Manual imports prepare text recognition while locating the Weixin window. PCs with the optional local OpenVINO runtime can run the same models faster, with automatic fallback to the original engine.
- Image copies wait for the file offer to settle, avoiding repeated reads of invalid paths. Scrolling checks overlapping pixels first and uses full matching when the view changes.
- Forwarded chats get a targeted second look at timestamps with missing sender labels, so adjacent messages are less likely to merge.

## Importing files after Weixin goes to the system tray

- Manual imports check that the desktop window is updating. If Weixin is on Discover or Contacts, Cantor returns to Chats and verifies the File Transfer Assistant heading.
- Pinned previews pause when Weixin is closed to the tray so a frozen view of past messages is never forced back onto the desktop. Minimize the window to keep previews active.
- Fixed selection when search results move while loading and duplicate image markers when a photo spans multiple screens in a forwarded chat.
- Mobile can load every original from a batch index even when a running older host lists only ten attachments. New imports need no archive. An incomplete index leaves the current draft untouched.

## Repeated forwards and Chinese text

- WeChat imports can recognize shortened filenames in record folders and duplicate copies of the same video. A shortened filename is accepted only when the original with the full name matches byte for byte.
- Non-interactive Codex helpers started in Antigravity scratch folders stay off the mobile home screen. Renamed chats, follow-ups and conversations continued by the user stay visible.
- If an affected helper chat received question marks, Cantor can show a matching local prompt with a source note. It never rewrites model history or resends the task.

## Videos and window changes in WeChat imports

- Fixed video durations being read as message timestamps and video previews being treated as photos. Cantor checks the duration, cover and completed file before importing a video.
- Brief overlays now allow a short wait for the same window and target to be verified again. Persistent obstructions or changed content stop the action and preserve the draft.
- Failed imports no longer leave a red 96% indicator.
- Returning to the chat list releases the media player immediately while keeping the exit animation.

## WeChat import startup and video matching

- The phone shows reported progress and elapsed wait time. It checks the original request for a result without triggering another capture.
- Cantor checks WeChat windows first and loads control and attachment readers on demand. Separate deadlines cover startup, window discovery and local storage.
- When WeChat keeps both an original video and a compressed copy, Cantor compares the cover, duration and multiple frames before choosing the original.

## WeChat albums and record windows

- Fixed false window-change warnings for short titles and nested photo albums. Cantor checks the content of reused windows and verifies the target again after pointer movement.
- Import more than ten originals from a forwarded chat. With an older host, files from the tenth onward are bundled for compatibility. The mobile page expands the originals in order and keeps the ZIP available if the index cannot load.

## WeChat attachments and task progress

- Cantor checks short forwarded chats for visible content. When text recognition misses spaces in an English filename, Cantor uses the size and source to verify the original and avoids guessing between matching local files.
- When WeChat reports that a file was received before it finishes writing, Cantor waits and checks again.
- Running chats distinguish the initial request from a confirmed follow-up. The timer still covers the whole turn. Cached receipts alone no longer indicate that the computer is online.

## WeChat forwarded chat history

When the first tap fails to open a forwarded chat or a nested record, Cantor verifies the original card before retrying. Fixed two issues that could interrupt an import when the last page had a blank margin or text recognition missed spaces between letters and numbers in a filename.

## Navigation and gestures

Chats slide in and out in opposite directions. Notifications, usage, search and engine tabs now transition smoothly. Drag a bottom sheet down by its handle or title to dismiss it, or release a short drag to let it spring back. With reduced motion enabled, pages switch immediately.

## Follow-ups and balance refresh

A single pin marks conversations for follow-up. Existing marks and notes are preserved. Follow-ups stay out of the automatic archive, and the timer restarts when the mark is cleared. Opening the quota panel checks stale DeepSeek balances and retries a failed check once. Balance and list timestamps are shown separately.

## Permissions in the composer

Tap the shield in a chat or new task to choose execution permissions. The duplicate shortcut in the attachment menu and built-in microphone input are gone. Audio file uploads and playback remain available.

## Automatic conversation archive

After 72 hours of inactivity, user conversations across all workspaces move to Cantor’s archive, except for conversations marked for follow-up. Active, queued and pending conversations and drafts stay visible. Restoring a conversation restarts its timer. Archiving does not delete files or messages.

## Large videos and filenames with spaces

Local Markdown links now resolve encoded spaces consistently for images, videos and documents. Large video exports support range playback and downloads within the existing file access scope.

## Conversations by workspace

The home screen groups conversations by workspace. Tap a folder to expand or collapse it. Active and pending counts stay visible. Search includes older conversations, and the home menu can switch back to grouping by status.

After 72 hours of inactivity, a conversation moves to the mobile archive without changing its original history. Running, queued and pending conversations stay on the home screen. Restoring a conversation starts a new 72-hour window.

## Image previews and command receipts

Fixed thumbnail generation for non-ASCII paths on Windows. Image slots now survive connection errors, retry at a smaller size and resume when the network returns. Downloads still use the originals. Command receipts now distinguish waiting for a model response from an unconfirmed connection.

## Math and diagrams on mobile

Equations display fractions, subscripts and exponents. Zoom Mermaid diagrams or view and copy the source. Both renderers are bundled with Cantor and load only when needed.

## Forwarded WeChat records

Cantor now rechecks the same page when images arrive late or the window briefly goes blank. Text recognition no longer consumes the page loading timeout. Existing drafts stay intact when an original cannot be verified.

## Mobile conversation attachments

Fixed raw Codex file references and names cut off at spaces. Standalone document references now appear as download cards in place. Copied replies retain the file names.

## WeChat import

Fixed false missing-file warnings in forwarded chat records. Capture now handles spaces between numbers and Chinese text, counts hard links to one original only once, and verifies the contents of repeated downloads.

Capture the latest message by default. Other ranges and screenshots are under More options. Captured files appear above the conversation and history, with removable references in your draft and no duplicate uploads.

## WeChat imports

Attachments share a directory scan per poll. Pinned previews reuse unchanged, verified text. Cantor waits for delayed images on the same page of a forwarded conversation. If originals remain unverified, it asks you to retry and keeps the draft.

## Mobile inbox

Internal child sessions from Codex, Antigravity and DeepSeek Harness no longer appear as separate conversations on the home screen. Parent conversations and their files remain available.

## A simpler Cantor 2.0 mobile workspace

The bottom bar now has four controls. The Dot shortcut has been removed from the 2.0 workspace. Classic and existing pairings stay intact. Send follow-ups from the task card and open supervision under More.

Start with a goal and optionally add acceptance criteria. Team settings keeps accounts, models, modes and budgets together. You still review the scope before submitting. A pixel crab highlights the active stage, pauses at decisions and respects reduced motion.

## Cantor 2.0 team workspace

The original Cantor 1.0 conversation list remains available. Choose Focus mode in the home menu for 2.0 and return from the top bar. A team can use Auto, Solo, Arena, Swarm or Hybrid. Review the goal, acceptance criteria, accounts and dispatch budget. Pin models and reasoning levels by role if needed.

The updated host can coordinate while the phone is away, work on isolated copies and flag conflicts, missing evidence or approval requests. Older hosts support text-only coordination while the phone page stays in the foreground.

Closing a batch early no longer puts an acknowledged item back into the draft. Single-task reviews keep the initial goal and require a specific issue before requesting a repair.

## Optional mobile Focus mode

Choose Focus mode in the home menu to see pending decisions, running steps and recent results together. Send a follow-up, queue it, save an idea or review multiple destinations before sending. The briefing tracks changes since you left. Routine completion alerts go to the local inbox by default.

Request a self-check or authorize a separate review of a single task on the updated host. You can cap the time and number of repair rounds. The reviewer checks evidence in the reply. You decide whether to accept the result.

Return to Classic restores your conversation list and alert preferences. It preserves drafts and permissions. If supervision is active, you can stop it separately. Switching views cannot undo submitted commands.

A new follow-up question now stays visible even if it arrives before the previous send is acknowledged.

## Mobile conversation list

Action needed now contains only requests for confirmation or a reply. Manually flagged conversations have their own collapsible Follow up group. Each occupies one line plus an optional note. Images load inside the conversation instead of on the home screen.

## Windows desktop checks

Cantor now skips Antigravity's automatic updater during background quota checks to prevent its console window from flashing. Quota reporting and update preferences for interactive use are unchanged.

When desktop recovery is enabled, Cantor still checks ChatGPT every 30 seconds. While the app stays open, Cantor normally starts a hidden PowerShell process only once every 10 minutes to verify its identity. If the process exits or the check fails, Cantor verifies it again immediately.

## Android 1.2.0

Android shares no longer have the old 40 MB per-file and 60 MB batch caps. Downloads verify each block and the total before opening the save picker. Connection controls use your palette and check for drafts and transfers before switching. Notification taps wait for the paired page. The connection panel offers optional Android-scheduled Dot notification checks for the current HTTPS connection. Huawei offline push remains specific to HarmonyOS.

## Persistent Dot pairing

Pair once with the updated Chrome extension and a personal phone that supports secure storage. Trusted phones no longer need a daily code. After restarting the PC or closing the tab, reopen the same Dot and select “Connect only this tab”. Revoke trust from either device when switching phones.

## Cantor 1.2.0 for HarmonyOS

One Cantor app now handles PC pairing, chats, file sharing and Huawei push notifications. Tap a Dot reminder to open the conversation directly. On a cold start, Cantor waits for the selected PC's page to load.

Install this update over the 1.1.1 push companion. If you used the older main app, check your saved PC connections and Dot pairing before removing it. The first switch between app IDs may require pairing again. Open the connection manager to check notification permissions and Huawei registration.

## HarmonyOS push companion 1.1.1 and WeChat capture

Paired Windows hosts can use Huawei Push Kit to deliver important Dot alerts. Tapping an alert opens the matching summary in the original Cantor app. Huawei's categories and rate limits apply. Notification Center delivery does not guarantee a banner. The approved work category is reserved for changes to schedules and meetings selected by the owner.

Two optional WeChat controls can restore a minimized window behind other windows and return its background conversation list to the top after input stops. Both controls default to off and reset when you turn off WeChat capture.

## HarmonyOS 1.0.7 and desktop notifications

Dot and Codex alerts share a live notification handler. Cantor can retry a lost connection while the app is running in the background. HarmonyOS retries a failed notification once with the same identifier. Device logs distinguish live receipt, catch-up and system publication without recording chat text or contacts. Alerts may still wait until you reopen a suspended or closed app.

## Live Dot alerts for pinned chats

When a highlighted WeChat or QQ row obscures the end of the pinned list, Cantor keeps the verified pinned rows above it and skips the uncertain row. Reading a clipped WeChat ellipsis as two dots or three no longer triggers another review.

While the phone is connected, the computer sends Dot alerts and due snoozed reminders to Cantor over the existing live connection. On reconnect, on return to the foreground and every 10 seconds, the app checks for missed alerts and skips duplicates. Notifications hide chat content and open the matching Dot summary. If the system suspends or closes Cantor, alerts may wait until you reopen it.

## 2026-12-16 Desktop tools on Windows

If the ChatGPT desktop app updates its connection configuration, Cantor asks the idle Codex instance to refresh tools before the next chat or message. Refreshing leaves approvals and running tasks unchanged and does not resend messages.

## 2026-12-16 Dot conversations (Windows preview)

Fixed a blank Dot view when a notification opens Cantor before the app returns to the foreground. Notification settings now include a local Dot test alert on the current phone. It sends no chat messages.

Dot chat now uses a centered avatar, blue and grey bubbles, and a floating composer in light and dark modes. Tap + to look up a pinned WeChat or QQ preview locally. The lookup stays out of the Dot conversation. Use the top-right menu to check pairing or disconnect, and the down arrow to return to the latest reply.

Choose to keep a phone paired for 24 hours. On a secure site with supported storage, reopening the mobile page can reconnect to the same computer tab. You can paste grouped digits and see attempts remaining or instructions for a fresh code.

HarmonyOS 1.0.6 opens Dot from a pinned alert and displays the relevant summary. Cantor labels local queries for the latest recorded WeChat or QQ pinned preview by display name. A missing match never opens the messaging app. Reopen Cantor to catch up after the system stops it. Huawei cloud push is not enabled in this build.

Select a signed-in ChatGPT Dot tab in Chrome, then open Dot on the Cantor home screen and enter the one-time code. Opening the paired mobile conversation automatically puts that Dot in the background. Use the extension to take control on the desktop or hand it back to the phone. Desktop drafts, attachments and dialogs pause sending. Status messages distinguish an interrupted draft from a missing send confirmation. Closing or reloading the tab ends the connection.

Only conversations started from this mobile session are mirrored. The view hides when the phone app goes into the background. The original conversation stays in ChatGPT. No model API key is required.

You can reserve the tab for 30 minutes from the extension panel or by pressing Ctrl + Shift + Y in the active Chrome Dot tab. Generate a pairing code later from the desktop extension. The code lasts three minutes. Cantor checks the Chrome window before entering text and again before sending it.

## 2026-12-16 Pinned conversations (preview)

On Windows you can opt in to reopening the ChatGPT desktop app when a pinned source is enabled and the app exits. A minimized app stays untouched. Pause recovery before intentionally quitting. Existing approval requirements stay in place.

Fixed a grey highlight on the first QQ row hiding the pinned group. On Windows, Cantor can optionally restart missing local components when a source is enabled. The running mobile page checks for alerts about every ten seconds.

Open Pinned conversations in the mobile notification center to enable WeChat and QQ preview capture separately on Windows. Check capture status, snooze an item, or mark it done. The first scan skips old messages. Previews may be cut short or missed. Dot needs access to the computer and must invoke the local skill. Alerts may be delayed when the mobile app is suspended.

Visible windows are checked for changes about every four seconds. Dots with event subscriptions can connect to a separate Cantor endpoint. An event carries only an ID. Dot uses the authorized computer to read the matching preview. The page shows subscription status separately from the last decision. The phone only needs access to Cantor.

For a dedicated OpenAI tunnel, the phone shows the last response and Dot’s subscription status. Supported clients also show whether the tunnel has received any requests since startup. Expand the Dot instructions to see the next step.

## 2026-12-16 Mobile alerts

The mobile app checks for local alerts from the paired computer, including when it reconnects. Each alert appears once per device. Enable Cantor notifications and allow notifications in the phone settings.

## v0.2.10 (2026-12-15) — HarmonyOS connections, progress and delivery receipts

### Conversation progress and running tasks

- Change execution permissions from an open conversation’s settings. The permission button becomes available again when saving finishes.

- Send and download buttons spring back on release. Lists and options respond more subtly. Scrolling cancels the press effect, and Reduce Motion keeps just the color change.
- When you send follow-up instructions during a task, earlier progress stays above your message. Late parts of the same update fill in where it started.
- Reopening a Codex conversation restores the checklist when Codex provides one. Once a new task starts, late checklists and completion events from the previous turn no longer overwrite its progress.
- A moving dot inside the Cantor C marks running tasks in the list and conversation header. It stays still when you enable reduced motion.

### Downloads on slow connections and faster model selection

- Downloads start with a small, high-priority request so you can see progress sooner. Each subsequent request adapts to the connection and asks for less data after a timeout.
- Cantor groups attachment checks and backs off when the gateway is unavailable. See download progress on your phone. If the connection drops or the gateway is temporarily unavailable, Cantor retries and resumes when it can verify that the file is unchanged. Tap Continue on the same page after retries pause.
- On HarmonyOS 1.0.5, Cantor receives the file and checks its size before opening the system save dialog. If you cancel or a write fails, choose a location again on the same page without downloading the file again.
- Model and reasoning changes appear immediately. The last selection wins. Sending waits for confirmation from your computer and keeps the draft if confirmation fails. Balance updates retain loaded reasoning levels for the same account and workspace.

### WeChat videos and large attachments

- Import the selected File Transfer video after matching its cover and duration. An incomplete or unverified download keeps your draft and asks you to retry.
- Mobile uploads and HarmonyOS sharing no longer have 40 MB per-file or 60 MB combined caps. Send up to ten attachments with chunked transfers, subject to available storage. Very large images are sent as original files.

### Connection and recovery

- Mobile loads the visible conversation or list first and reuses downloaded modules. Live updates reconnect after an interruption or a return to the foreground without creating duplicate connections.
- HarmonyOS can use the first healthy alternate route to the same computer. Drafts, attachments and pending actions keep the current page open.
- On supervised Windows installations, reloading checks active work and queues again and keeps the supervisor running. The console confirms success only after a new service on the same computer responds.

### Added

- In the Codex reasoning picker, tap the lightning bolt at the top left to change speed, or reset at the top right to restore the default reasoning level. Faster speeds use more of your allowance and apply from the next turn.
- The Dusk mobile interface adds conversation search, collapsible groups, swipeable galleries and a preview of merged WeChat records before import.
- Copy your messages on mobile. A single copy button below each final assistant reply preserves line breaks, code and tables. Tap the conversation title or the list’s “…” menu to rename, pin within a group, flag for follow-up, archive or restore a conversation.
- The mobile home screen separates conversations awaiting a reply from running and completed ones. Queued, failed and interrupted tasks are labeled. Tasks started directly in DeepSeek Harness on your computer now show their status on mobile while you review progress or write a draft.
- Checking quotas no longer sends a test message to Claude. Use observed rate-limit events and local records instead.
- Refresh DeepSeek in parallel with other providers. Discard earlier balances on account changes, disabled profiles, and switches to custom endpoints.
- Show the actual DeepSeek balance timestamp on mobile. Repeated taps reuse the warm process but fetch a fresh balance every time. Earlier profile updates cannot overwrite the result.
- On older desktops with the local balance extension, load the balance alongside the other providers. Show the result and enable another refresh as soon as the balance arrives.
- On supported DeepSeek Harness installations for Windows, refresh the official API balance using the installed usage plugin. Failed reads keep the last balance marked as stale.
- Get one alert per low-quota period. Stale DeepSeek balances show the last sync time. Scan or tap to open the official API top-up page.
- Swipe through batches of more than four images or open the full grid. New images are flagged without moving the current page. Page numbers sit closer to wide images. Three portrait images now appear side by side without cropping. Tap an image to download the original.
- Both HarmonyOS and Android keep separate connections for computers sharing a relay, verify computer identity on automatic failover with exponential recovery backoff, receive system/WeChat shared files and text directly, and guard multi-file uploads and downloads per paired profile.
- Check whether a request arrived after losing a response. Uncertain queued requests wait for your review before retrying.
- Load earlier messages from the top of a chat and expand steps on demand without losing your reading position.

### Improved

- Codex, Antigravity and DeepSeek share a composer that grows as you type and keeps the last line in view when you reopen the keyboard at the end of a draft. Model and reasoning level share one control. Permissions are under +. Tap the computer icon on the home screen for connection status.
- Images appear directly in the conversation without a comparison button. Tap to zoom, browse, see all or download. The HarmonyOS connection panel follows your theme and keeps long addresses separate from the active line indicator.
- Replies and approvals show immediate feedback. After a disconnect the phone checks delivery, and a failed submission keeps your answers. The lightning button checks again and explains missing speed options on older hosts.

- Restored the animated dot cube while a model is working. The reasoning slider follows the model’s supported levels, shows violet particles and ∞ on Persistent, and has a reset button at the top right.
- Tap the reasoning level below the composer and drag to adjust it. Changes are saved on release. Model, permission, notification, usage, connection and appearance settings now share a consistent layout.
- Landscape and portrait images placed side by side now share the same height. In a group of three, the larger image lines up with the two smaller ones. All images keep their original proportions.
- Codex and Antigravity share the same expandable activity summaries. The latest message appears without a progress label or update count. Intermediate images appear below the summary as results arrive. Paired views use thumbnails, open larger previews on tap and preserve the originals for download. Long timelines load on demand. Final answers, questions and attachments stay separate.
- Faster thread list loading, 4-way concurrent chunked uploads, background pre-compression and pre-upload on file selection with reference-based image delivery to eliminate double uploads, plus responsive download and system-share handling on HarmonyOS and Android.

### Fixed

- When another client controls a conversation, mobile now explains why a follow-up was queued. Cancel shows immediate feedback and removes only the confirmed item. Delayed updates no longer bring it back.
- If a video preview fails, you can retry or download the original. Changing permissions preserves the current reasoning level. Notification links stay on the computer connection that received them.
- The desktop supervisor allows active work more time to recover from stalls and confirms an outage before restarting. After a missed heartbeat, mobile clients check for a new server instance and reconnect to sync conversations.
- A Team workspace with quota remaining could show an old exhausted state or another account’s usage. Real limits and spending restrictions still appear.
- Repeated messages could merge, late replies could replace newer data, and follow-ups could interrupt a running task. Duplicate approvals are now rejected.
- Restored updates after disconnects and fixed attachment mix-ups when switching computers, overlapping downloads and incomplete system shares.
- Fixed duplicate bubbles and inverted ordering when steering reused synthetic turns, deduplicated DeepSeek's bottom status bar against active tool rows, and aligned markdown blockquotes and composer attachment placement with Claude's mobile style.

- A truncated file link in an older message no longer blocks conversation loading or other image previews. On older servers, the mobile page retries only the affected conversation using a compatible read. File names containing a literal percent sign work again. Error toasts no longer block the remove-attachment button.

### Previous update · 2026-12-07

Summary: Extended the manual Direct Switch watchdog timeout from 4.5s to 10s to better tolerate slow cross-node wireless Mesh connections.

### Added

- add config icon to scrollable provider tabs and hide unavailable agents by default
- add terminal drawer, ZCode & generic ACP CLIs, IQ Bench, usage analytics, and security hardening
- add pasted file upload, Flash dispatch planner, and unify RemoDeck branding
- add sprite fullscreen phone call, single-entry orchestration, and park updates
- add task tree, shared memory vault, skill sync, and hub bindings
- add cross-platform launchers, icons, and updater improvements
- pinned tickets with acceptance criteria, automation cards, follow-up context
- judge harvest and write answers with the model by default
- conversational assistant panel, park tour, HUD action badges, mobile drawer
- read-only Q&A, park signals, work-order cards, tour and alias memory
- butler sprite, sprite brain state machine, building signal badges
- realign clients after an upstream history rewrite
- allow auto-compact thresholds up to 900K
- Mermaid diagrams, unarchive actions, 3D factory and stats polish
- bilingual user-facing release notes in update panel
- detect Homebrew cask installs for CLI maintenance
- AGY auto-compact before send and archived-thread recovery
- opt-in shared memory vault with one-line session pointer
- add 14-second animated overview GIF to Chinese and English READMEs

### Improved

- unify sprite dispatch and confirmation flow onto server proposals
- extract shared NdjsonWorkerClient and harden test runner stability
- split sprite controller and assistant service by responsibility
- retire legacy voice call modal and coordinator

### Fixed

- extend manual LAN direct switch timeout to 10s
- disable unsolicited auto-LAN redirect and relax switch timeout to 4.5s
- use sliders settings icon for provider tabs config button
- sync hidden agent tabs, filter composer accounts, and fix npm/quota discovery
- wait for process exit and port release before restart
- avoid false launcher bootstrap when server is already running
- harden antigravity ACP lifecycle, scheduler labels, and relay switcher
- give the sprite conversation room while typing on mobile
- keep card actions working when a card changes type; flatten card buttons
- compact thread tails, evidence time budget, readable card lines
- keep full utterances, prefer whisper turbo with project hotwords, ask back on unresolved targets
- hide child console windows for git, sqlite3, codex, and voice spawns
- use env -u CLAUDE_CONFIG_DIR for default profile CLI login
- improve mobile layout responsiveness for Dream Factory list mode
- deduplicate Cockpit desktop dedicated CLI profiles during discovery
- brace REMOTE_MODE before full-width punctuation for macOS bash 3.2

### Notes

- refresh RemoDeck pain-point intro and 3D overview GIFs
- upgrade check-syntax with AST no-undef, ESM graph, and HTML invariants
- Merge branch 'feat/sa-c-panel' into feat/sprite-assistant
- Merge branch 'feat/sa-b-3d' into feat/sprite-assistant
- scaffold stylesheets for sprite assistant phase 1
- strip maintainer-specific data and add no-private-content rule
- rename project and repository links to RemoDeck
- switch license from AGPL-3.0-only to MIT
- revamp landing page, restore README.zh-CN.md, and use raw.githubusercontent install URLs
- refresh overview GIFs with upgraded 3D Dream Factory and Sprite Assistant UI
- use raw.githubusercontent.com URLs in English README

## v0.2.9 (2026-12-06) — Smarter LAN Direct Switch

Summary: Disabled unsolicited auto-redirect to LAN on shared WAN IPs in favor of the one-tap manual Direct Switch button, and relaxed the LAN switch timeout from 1.8s to 4.5s for wireless Mesh stability.

### Added

- add config icon to scrollable provider tabs and hide unavailable agents by default
- add terminal drawer, ZCode & generic ACP CLIs, IQ Bench, usage analytics, and security hardening
- add pasted file upload, Flash dispatch planner, and unify RemoDeck branding
- add sprite fullscreen phone call, single-entry orchestration, and park updates
- add task tree, shared memory vault, skill sync, and hub bindings
- add cross-platform launchers, icons, and updater improvements
- pinned tickets with acceptance criteria, automation cards, follow-up context
- judge harvest and write answers with the model by default
- conversational assistant panel, park tour, HUD action badges, mobile drawer
- read-only Q&A, park signals, work-order cards, tour and alias memory
- butler sprite, sprite brain state machine, building signal badges
- realign clients after an upstream history rewrite
- allow auto-compact thresholds up to 900K
- Mermaid diagrams, unarchive actions, 3D factory and stats polish
- bilingual user-facing release notes in update panel
- detect Homebrew cask installs for CLI maintenance
- AGY auto-compact before send and archived-thread recovery
- opt-in shared memory vault with one-line session pointer
- add 14-second animated overview GIF to Chinese and English READMEs

### Improved

- unify sprite dispatch and confirmation flow onto server proposals
- extract shared NdjsonWorkerClient and harden test runner stability
- split sprite controller and assistant service by responsibility
- retire legacy voice call modal and coordinator

### Fixed

- disable unsolicited auto-LAN redirect and relax switch timeout to 4.5s
- use sliders settings icon for provider tabs config button
- sync hidden agent tabs, filter composer accounts, and fix npm/quota discovery
- wait for process exit and port release before restart
- avoid false launcher bootstrap when server is already running
- harden antigravity ACP lifecycle, scheduler labels, and relay switcher
- give the sprite conversation room while typing on mobile
- keep card actions working when a card changes type; flatten card buttons
- compact thread tails, evidence time budget, readable card lines
- keep full utterances, prefer whisper turbo with project hotwords, ask back on unresolved targets
- hide child console windows for git, sqlite3, codex, and voice spawns
- use env -u CLAUDE_CONFIG_DIR for default profile CLI login
- improve mobile layout responsiveness for Dream Factory list mode
- deduplicate Cockpit desktop dedicated CLI profiles during discovery
- brace REMOTE_MODE before full-width punctuation for macOS bash 3.2

### Notes

- refresh RemoDeck pain-point intro and 3D overview GIFs
- upgrade check-syntax with AST no-undef, ESM graph, and HTML invariants
- Merge branch 'feat/sa-c-panel' into feat/sprite-assistant
- Merge branch 'feat/sa-b-3d' into feat/sprite-assistant
- scaffold stylesheets for sprite assistant phase 1
- strip maintainer-specific data and add no-private-content rule
- rename project and repository links to RemoDeck
- switch license from AGPL-3.0-only to MIT
- revamp landing page, restore README.zh-CN.md, and use raw.githubusercontent install URLs
- refresh overview GIFs with upgraded 3D Dream Factory and Sprite Assistant UI
- use raw.githubusercontent.com URLs in English README

## v0.2.8 (2026-12-05) — Desktop Launcher, Windows Restart & Account Filtering Stability

Summary: Fixed false desktop launcher bootstrap when already running, Windows upgrade/restart port conflicts, composer available-account filtering, and multi-Node CLI upgrades.

### Added

- add terminal drawer, ZCode & generic ACP CLIs, IQ Bench, usage analytics, and security hardening
- add pasted file upload, Flash dispatch planner, and unify RemoDeck branding
- add sprite fullscreen phone call, single-entry orchestration, and park updates
- add task tree, shared memory vault, skill sync, and hub bindings
- add cross-platform launchers, icons, and updater improvements
- pinned tickets with acceptance criteria, automation cards, follow-up context
- judge harvest and write answers with the model by default
- conversational assistant panel, park tour, HUD action badges, mobile drawer
- read-only Q&A, park signals, work-order cards, tour and alias memory
- butler sprite, sprite brain state machine, building signal badges
- realign clients after an upstream history rewrite
- allow auto-compact thresholds up to 900K
- Mermaid diagrams, unarchive actions, 3D factory and stats polish
- bilingual user-facing release notes in update panel
- detect Homebrew cask installs for CLI maintenance
- AGY auto-compact before send and archived-thread recovery
- opt-in shared memory vault with one-line session pointer
- add 14-second animated overview GIF to Chinese and English READMEs

### Improved

- unify sprite dispatch and confirmation flow onto server proposals
- extract shared NdjsonWorkerClient and harden test runner stability
- split sprite controller and assistant service by responsibility
- retire legacy voice call modal and coordinator

### Fixed

- sync hidden agent tabs, filter composer accounts, and fix npm/quota discovery
- wait for process exit and port release before restart
- avoid false launcher bootstrap when server is already running
- harden antigravity ACP lifecycle, scheduler labels, and relay switcher
- give the sprite conversation room while typing on mobile
- keep card actions working when a card changes type; flatten card buttons
- compact thread tails, evidence time budget, readable card lines
- keep full utterances, prefer whisper turbo with project hotwords, ask back on unresolved targets
- hide child console windows for git, sqlite3, codex, and voice spawns
- use env -u CLAUDE_CONFIG_DIR for default profile CLI login
- improve mobile layout responsiveness for Dream Factory list mode
- deduplicate Cockpit desktop dedicated CLI profiles during discovery
- brace REMOTE_MODE before full-width punctuation for macOS bash 3.2

### Notes

- refresh RemoDeck pain-point intro and 3D overview GIFs
- upgrade check-syntax with AST no-undef, ESM graph, and HTML invariants
- Merge branch 'feat/sa-c-panel' into feat/sprite-assistant
- Merge branch 'feat/sa-b-3d' into feat/sprite-assistant
- scaffold stylesheets for sprite assistant phase 1
- strip maintainer-specific data and add no-private-content rule
- rename project and repository links to RemoDeck
- switch license from AGPL-3.0-only to MIT
- revamp landing page, restore README.zh-CN.md, and use raw.githubusercontent install URLs
- refresh overview GIFs with upgraded 3D Dream Factory and Sprite Assistant UI
- use raw.githubusercontent.com URLs in English README

## Unreleased

### Added

- **Session "Follow-up" Flag & Topbar Auto-Summary**: Mark sessions that still need follow-up so they stand out across the sidebar, project board, task strip, overview, and top bar. Enabling follow-up automatically generates a concise background summary of what the session is waiting on (with deterministic local fallback when no lightweight model is available), and clicking the top-bar pill lets you edit the note, re-summarize, or mark it resolved—plus a sidebar filter when follow-up items exist.
- **Codex token import and refresh**: Import `auth.json` or automatically extract complete credentials from prose, code blocks, and wrapped JSON, then refresh OAuth tokens through Codex's native flow. Every replacement preserves the original file in that instance's credential inbox, with account labels, timestamps, and one-click restore. Restoring also preserves the outgoing credentials.
- **Built-in interactive terminal drawer (`Ctrl+\``)**: Open a real PTY shell right inside RemoDeck aligned with your active project directory—complete with multiple tabs, resizable/maximizable drawer, 1-click presets for detected CLIs (Codex, Claude, Agy, OpenCode, Gemini, Aider, Pi), "Insert output to AI", and mobile quick keys over relay-compatible HTTP/SSE.
- **First-run engine onboarding & in-app login**: New users can install and sign in to **Codex** (browser OAuth, device code, or API key), **Claude Code (API Supported)** (Claude.ai subscription, Console, or Anthropic-compatible API Key/Base URL presets for DeepSeek, Kimi, Zhipu GLM, MiniMax, Alibaba Bailian, Volcengine Ark, SiliconFlow, Anthropic API, or custom relays), **Antigravity (`agy`)**, Grok, Qoder, and ZCode directly inside RemoDeck without juggling external terminals or apps; Instance Manager also supports configuring and one-click probing Claude API endpoints (keys stay in native `settings.json` and are never echoed back).
- **ZCode (Z.AI) support**: Added native ZCode integration with automatic CLI and desktop-runtime discovery, read-only SQLite session history sync, in-app `zcode login` OAuth flow, dynamic model/thought-level switching, streaming tool/reasoning updates, permission and user-input approvals, and turn cancellation.
- **Auto-discover local ACP CLIs at startup & on-demand rescan**: Built a generic ACP provider base (`GenericAcpProvider`) that automatically detects and connects installed **Gemini CLI, OpenCode, Qwen Code, Kimi Code, CodeBuddy, iFlow CLI, Cline, Goose, Kiro CLI, Auggie, GitHub Copilot, and Mistral Vibe** binaries (including `~/.bun/bin`, `~/.volta/bin`, and `~/.cargo/bin`) with full structured chat, approval cards, `/goal`, execution stats, and search indexing—plus optional `<dataDir>/custom-clis.json` overrides and one-click hot rescan.
- **Universal cross-platform Computer Use skill (`remodeck-computer-use`)**: Added a cross-platform Accessibility-Tree desktop automation skill (`agent-desktop`) with multi-client skill sync and one-click runtime check/install in Settings and `remodeck skill`.
- **SVG IQ Bench & read-only share page**: Benchmark multiple agents, models, and reasoning efforts side-by-side on live animated SVG tasks—with live latency/speed metrics, blind reveal, clean-stage video recording, offline single-file HTML export, and shareable read-only web links that can mask local account labels.
- **Local Usage Analytics (`remodeck usage`)**: Privately track UI clicks and panel dwell funnels locally on disk (with zero prompts, titles, or local paths logged), inspect underused features or generate an AI declutter prompt in-app, or query via `remodeck usage`.
- **Local app desktop launch & read-only share links**: Launch installed local companion apps directly on your desktop when browsing locally (blocked remotely for safety), and create scoped, optional read-only relay share links per app with independent revocation.

### Improved

- **CLI version checks & auto-update across all engines**: Expanded CLI maintenance beyond Codex and Claude to **Grok, Qoder, Antigravity (`agy`), ZCode**, and auto-discovered ACP CLIs (Gemini CLI, OpenCode, Qwen Code, Cline, Auggie, Copilot), respecting each tool's real install source (npm, Homebrew, native self-update, or desktop-bundled runtime).
- **Attachment picker supports any file type**: The composer attach button (including mobile hold-to-talk mode) now accepts documents, PDFs, archives, audio/video, and any other file alongside images. Non-image files (and browser-undecodable images) are saved to the host temporary uploads folder and shown as previewable, removable attachment chips until sent.
- **Task tree grouped as Factory → Project → Main task → Subtask**: The tasks modal now folds tasks by factory, then by project, with open/total counts on each group. Tasks that belong to no factory go to "Standalone workspaces" (project named after the working directory) or "Misc".
- **Deterministic task placement rules**: A main task is placed by a fixed order: manual pin → longest working-directory match → project recorded at creation → project of a linked session → fallback group. The same work always lands in the same parent/child chain, and subtasks always follow their main task. Task details show which rule placed it.
- **Duplicate tasks merge automatically**: Asking for an open task with the same title in the same project (ignoring case, punctuation, and filler words like "please" or "continue") merges into the existing task and logs it in the timeline instead of creating a duplicate.
- **Pin a task to a project**: Change a main task's project from its details panel to pin it; choose "Auto (by rules)" to hand it back to the rules.
- **Dispatch split by project**: An instruction dispatched to several projects now creates one main task per project; only multiple routes within the same project become subtasks of one main task.
- **Upgraded Execution Statistics**: Added a plain-language model speed and reliability leaderboard, sortable metric columns, trend charts, and recent per-turn breakdowns to compare models and reasoning levels at a glance.
- **Weekly automatic memory compaction & snapshot rollback**: Shared memory now runs weekly rule and semantic cleanup with automatic snapshots before edits so you can inspect diffs or roll back any compaction safely.
- **LAN auto-switch, stateless Relay v2 & 24-concurrent app forwarding**: Automatically detects when your phone is on the same LAN as your host for one-tap direct switching (with automatic watchdog fallback), upgrades relay auth to stateless HMAC cookies, and supports 24 concurrent app requests / 6 SSE streams.
- **Cross-tab shared SSE & automatic thread-load retry**: Multiple browser tabs on the same origin share a single EventSource via Web Locks + BroadcastChannel and seamlessly promote a new leader when tabs close; transient thread read errors retry automatically.
- **3D Factory & Sprite simplification with WebGL context recovery**: Streamlined the 3D inspector and Sprite cards for clarity and added automatic WebGL context-lost recovery so the 3D view bounces back cleanly.
- **Directory preview, multi-select & skippable multi-question cards**: File previews now browse directory listings safely (hiding sensitive files and escaping symlinks), bulk thread selection is smoother, and multi-question approval cards support skipping individual prompts cleanly.

### Fixed

- **CLI upgrades targeting another installation**: Fixed npm-installed CLIs such as CodeBuddy on macOS / Linux reporting a successful update command while the active version stayed unchanged when multiple Node installations coexist. Upgrades now explicitly target the active CLI's installation directory.

## v0.2.7 (2026-11-27) — Sprite Upgrade: Real AI Assistant, Fullscreen Chat, and Live Voice Call

Summary: The sprite is no longer limited to rigid progress templates—chat freely, brainstorm plans with full awareness of your park, tickets, and memories, open fullscreen from any screen, or switch to a live full-screen voice call that can execute approvals, continuations, and dispatches.

### Added

- **Tree-structured Tasks & Cross-Session Linking**: Keep multi-session work organized in parent/child task trees instead of flat threads—pin any reply as a planning anchor (`Pin plan`) for one-click jump-back, spawn sibling or subtask sessions while the original session keeps running (with lazy draft creation and same-directory sibling warnings), attach external sessions, and track append-only progress timelines.
- **Built-in Shared Memory & `remodeck-memory` Skill**: Out-of-the-box shared memory and task CLI (`remodeck task`, `remodeck memory`, `remodeck skill`) with optional custom Obsidian vault path and one-click skill sync for Claude Code, Codex, and Antigravity.
- **Fullscreen AI assistant**: Tap "Sprite" in the top bar from any page (or the expand icon in 3D) for a clean full-screen chat with Markdown replies, live model switching, and confirmation cards before write actions; pauses background 3D rendering to save battery.
- **Full-screen live voice call**: Tap "Voice Call" for a glowing orb call screen with continuous listening, single-round-trip ASR + LLM + TTS, barge-in without clipping first words, mute/keyboard controls, call minimization without disconnecting, and a toggle between auto-run and ask-first for actions.
- **Browser paste & drop upload for any file**: Pasting or dropping non-image files (PDFs, docs, code) in the composer automatically uploads them locally and inserts clickable file links.

- **Butler robot look**: A larger butler robot replaces the old sprite. Its face screen changes with its state (patrol, thinking, good news, worry, listening, and more), it patrols buildings that need attention, and tapping its speech bubble takes you straight there.
- **Ask for progress in plain words**: Ask things like "how is the demo shop going" or "where is it stuck" in the sprite panel. It shows which threads, commits, and task cards it is checking, answers with where things stand first, then lists sources you can tap to open the thread or fly to the building. When a name is ambiguous it offers two candidates and remembers your pick.
- **Building signal badges and work orders**: Each building label shows its most urgent mark: `!` waiting on you, `$` ready to harvest, a construction sign for stalled. Inferred-only cases show a faint dashed "$ likely harvest". Tap a mark to open a work-order card: resume (sent back to the original thread, never a new one), harvest, remind me later (8 AM tomorrow), park, or mark done.
- **Park tour and catch-up**: On your first visit of the day, or after being away two hours or more, the sprite walks you through the buildings that need attention; if nothing does, it says one line and stays out of the way.
- **HUD action counters**: New "waiting / harvest / stalled" counters in the HUD fly you to each building in turn. Lv, likely-harvest, running staff, overclock, and the rest of the game layer are all kept.
- **Sprite memory**: Settings now list the line aliases the sprite has learned, with one-tap clear.
- **Pin a thread as a ticket, with acceptance criteria**: Tap "Pin as ticket" in the thread's More menu or on a reminder card. A model drafts a goal and 1–4 checkable acceptance criteria from the thread, and you can edit them any time. Harvest then lights gold only when every criterion is met, and the card says what is still missing. A ticket that goes 3 days without movement resurfaces. Resuming from a ticket card sends the goal and criteria along and runs in Goal mode until they are met. Say "my tickets" to the sprite to see where each one stands.
- **Scheduled-task results surface in the park**: A scheduled run that fails to start becomes a "!" card with the reason and a "Retry" button. Threads started by a scheduled task are labelled with that task. Results from tasks that run in your home folder, outside any line, get their own stop on the park tour.

### Improved

- **Unified RemoDeck branding**: Web UI, relay pages, and macOS / Windows / Linux desktop shells now consistently display **RemoDeck** and clean up legacy shortcuts during install/upgrade.
- **Faster smart-dispatch planning & tier routing**: Smart dispatch defaults to lightweight planning with automatic fallback across healthy providers, and keeps metrics/collection jobs on fast models.
- **Confirm-before-dispatch**: When you say "dispatch …", the sprite first restates who will do what on which line and only sends after you confirm; ordinary questions are no longer mistaken for dispatches.
- **Harvest is judged by a model**: After each round in a thread, the sprite asks a model (through the Gemini / Codex / Claude CLIs you are already signed in to) whether the work was delivered and actually verified. Gold "harvest" lights up only with hard evidence, and the card shows that evidence; claims without proof stay dark. Stage-based guesses still show "likely harvest", and the old wording rules are the fallback when no model is available.
- **Follow-ups keep their context**: When you follow up with "what about it" or "then what", the sprite passes the previous few turns to the model so it understands what you mean. The old "car mode" is now hands-free mode: the sprite panel header has a visible "Hands-free" button that listens, speaks replies, and lets you interrupt by talking.
- **Answers are written by a model by default**: Progress and history questions are condensed by a model into a few lines, each with a source; the template is only the fallback when no model answers or the answer lacks sources.
- **An opening line with a point of view**: Opening the panel tells you which line deserves a look right now with one suggested action; quick prompts adapt to the selected building.
- **Cleaner mobile layout**: The HUD fits on one row with quality, perspective, and stock-take tucked into "⋯"; the sprite opens as a bottom drawer that also holds the dispatch input.

### Fixed

- **No more stray background threads**: Internal threads used for automatic stock-takes and planning no longer show up in the thread list, search, or completion alerts, and don't count as running staff.

## v0.2.6 (2026-11-25) — Global Search, Human-Verify Panel, Codex Compatibility Mode, and Thread Polish

Summary: Adds cross-thread global search and a "needs you in person" verification panel, a compatibility mode for Codex accounts restricted to the official client, and fixes a batch of thread-history, quota-display, and paste issues.

### Added

- **Global thread search**: Search content across all Codex / Claude / Antigravity threads by keyword; hits show a context snippet and jump straight to the thread.
- **Human-verify panel**: When an automated flow hits a captcha, QR scan, or any step only you can do, a verification panel (plus a floating HUD on macOS) appears; finish it, submit, and the flow continues. Other projects can plug in through the generic API.
- **Folder picker for new threads**: Pick the working directory with the native folder dialog when starting a thread — macOS, Windows, and Linux.
- **Codex compatibility mode**: When an account is limited to the official client, you are prompted and can switch to a compatibility mode, and switch back to the default any time.
- **Tidier thread titles**: Titles follow a "subject｜topic" format; once locked they are no longer overwritten by drifting upstream titles, and forks inherit a clean title.

### Improved

- **More accurate quota**: Claude's 5-hour and weekly windows reflect real data, stale samples no longer masquerade as "plenty", and the last view is kept if a refresh fails.
- **Readable sleep state**: While Codex waits or sleeps, the activity panel says so and clears leftover hints when it ends.
- **Sturdier long-content preview**: Large-file preview, bare-URL linking (stops correctly at CJK punctuation and bold markers), and paths containing spaces are all more reliable.
- **3D factory and project board**: More interaction and styling polish, clearer project board information.
- **More complete Antigravity history**: Question cards, error steps, and retry state now show up in history.

### Fixed

- **Fork history no longer balloons**: Repeated refreshes do not duplicate turns; a new turn adds exactly one.
- **Reading position no longer jumps to the top**: Staying put or loading earlier history in a long thread no longer snaps back to the first turn, and collapsed state does not leak between turns.
- **Cleaner image paste**: Copying images from Lark, Finder, etc. strips the attached local path or filename while keeping your own text and normal links.
- **Messages sent while busy are kept**: When Codex is busy, text and images stay queued and are sent automatically once idle.

## v0.2.5 (2026-11-24) — In-Car Voice: Full Sentences, Accurate Project Names, Ask-Back

Summary: Fixed the issues that hurt voice use while driving most — sentences cut in half, misheard project names, and replies that ran too long.

### Added

- **"Heard you" chime**: Voice calls and the Sprite Assistant play a short chime when they catch the end of what you said, so you know it was received without looking.
- **Ask-back when a project isn't found**: Instead of reading out a technical error, voice now asks "A or B?" — just say the project name to continue.

### Improved

- **Sentences stay whole**: Pauses of up to 1.6 seconds no longer split one sentence into two, so you can think mid-sentence while driving.
- **Better project-name recognition**: Speech recognition now prefers the more accurate Whisper turbo model and is primed with your project names and common terms.
- **Clearer audio**: The microphone filter now keeps more high-frequency detail, which helps with sounds like "s" and "sh".
- **Shorter replies**: Spoken replies lead with the conclusion and stay within a sentence or two.

### Fixed

- **Nothing is lost while the AI is busy**: Extra sentences spoken while the AI was thinking or talking used to be dropped; they are now stitched together and sent in full.
- **Sprite barge-in keeps your first words**: Interrupting the Sprite while it speaks no longer loses the start of what you said.

## v0.2.4 (2026-11-21) — 3D Dream Factory Polish, LAN Switch & Anonymous Usage Ping

Summary: Upgraded the 3D Dream Factory overview and Sprite Assistant, added quick LAN access switching, improved file/image previewing, and introduced an opt-out anonymous startup ping.

### Added

- **Quick LAN Access Switching**: View and switch local network URLs directly so phones and tablets on the same Wi-Fi can connect effortlessly.
- **Opt-Out Anonymous Usage Ping**: Sends a lightweight startup/daily ping containing only a hashed instance ID, version, OS, arch, and Node major version; disable anytime via `AGENT_CONTROL_DISABLE_TELEMETRY=1` or `DO_NOT_TRACK=1`.

### Improved

- **3D Dream Factory & Sprite Assistant**: Enhanced 3D workspace visuals, mission overview sync, and sprite status feedback.
- **Higher AGY Auto-Compact Threshold**: Allows raising the Antigravity pre-send auto-compact threshold up to 900K tokens.
- **Markdown File Links & Image Preview**: Refined local file link resolution and image preview sizing inside chat replies.

### Fixed

- **Hide Background Console Windows on Windows**: Fixed `git`, `sqlite3`, `codex`, and voice worker spawns occasionally flashing blank console windows on Windows during overview, quota, or profile discovery refreshes.

## v0.2.3 (2026-11-19) — Inline Mermaid Diagrams, Unarchive & Clearer Execution Stats

Summary: Render Mermaid flowcharts inline in chat, unarchive archived Codex sessions in one click, read human-friendly model speed stats, and view dedicated user-facing release notes.

### Added

- **Auto-Compact AGY Context Before Sending**: When an Antigravity session's context has grown about 60K tokens since its last compaction (adjustable or off in Settings), it is compacted automatically right before your next message is sent, with nothing lost or re-queued, which saves a lot of weekly quota.
- **Inline Mermaid Diagram Rendering**: Flowcharts, sequence diagrams, and state diagrams in replies automatically render as crisp vector diagrams with fullscreen zoom and source-code toggle.
- **One-Click Codex Unarchive**: Unarchive an archived Codex thread directly from the composer banner or error bar without switching back to the native CLI.
- **Scheduled Task Auto-Unarchive Fallback**: Managed scheduled tasks automatically unarchive an archived target thread—or fall back to a fresh session when needed—so overnight automations keep running.
- **Dedicated User-Facing Release Notes**: The update modal highlights clear Added, Improved, and Fixed takeaways for end users while keeping raw git commits collapsible on demand.

### Improved

- **Plain-Language Execution Stats**: Summary cards surface fastest time-to-first-token, output speed (tok/s), fastest completion, and top model directly instead of obscure percentages.
- **Full Model Badge Labels**: Fixed truncation for long model names (Neon, 3.8 Flash, GPT-6.2-ASTRA) and custom multi-account labels inside status badges.
- **3D Dream Factory & Cross-Platform Desktops**: Supports natural-language Dream Factory layout reorg, system-matching light/dark desktop window themes, and smoother Windows / Linux installation and self-updates.
- **Daylight Contrast & Mobile Ergonomics**: Refined light-theme contrast, mobile long-press session menus, forked thread merging, and large history loading.

### Fixed

- **Token Speed Calibration**: Fixed legacy stats caches stuck on "No speed data" and filtered inflated throughput spikes caused by replayed historical messages.
- **Per-Thread `/goal` State Isolation**: Fixed switching between threads sharing stale `/goal` auto-continue composer state.

## v0.2.2 (2026-11-16) — Faster Voice Copilot Models & Stability Improvements

Summary: Sped up lightweight voice routing models, accelerated huge session loads, and added an in-modal Restart Service button.

### Added

- **In-Modal Service Restart**: Restart the managed background service directly from the update modal with clear inline error diagnostics if restart fails.
- **Cross-Agent Handoff & Qoder CLI**: Resume existing sessions with a different agent, pick models/reasoning levels freely, and manage local Qoder CLI sessions.

### Improved

- **Lower-Latency Voice Copilot**: Switched lightweight voice routing to Claude Sonnet / GPT-6.1 Terra low-reasoning modes to shorten back-and-forth pauses.
- **Large History Performance**: Significantly faster loading and pagination for multi-thousand-line transcripts.

### Fixed

- **Windows Self-Update & Path Compatibility**: Stopped self-updates from terminating the restart helper (`taskkill /T`) and fixed installs under usernames or paths containing spaces or non-ASCII characters.

## v0.2.0 (2026-11-16) — Auto-Update Panel & Unified Multi-Agent Monitor

Summary: Added cross-device update checks, idle auto-restart, fingerprint-tracked desktop app sync, and upgraded the 4-agent live monitor.

### Added

- **One-Click & Idle Auto-Update**: Check for remote updates from desktop or phone and automatically pull + restart cleanly when the working tree is clean and no turns are running.
- **Desktop Shell Sync**: Tracks native desktop wrapper version and source fingerprint so server updates automatically rebuild and sync the desktop app when needed.

### Improved

- **Multi-Agent HUD & Account Aliases**: Upgraded live status, queue counters, and automatic multi-account labels across Codex, Claude Code, Antigravity, and Grok.

## v0.1.0 (2026-11-16) — Initial Public Release

Summary: Introduced the unified local multi-agent console, zero-config QR mobile relay, and native macOS desktop shell.

### Added

- **Unified Multi-Agent Management**: Consolidated Codex, Claude Code, and Antigravity sessions with live streaming, interruption, turn queuing, and remote follow-ups.
- **QR Mobile Pairing & Desktop App**: Built-in Cloudflare Quick Tunnel QR pairing, self-hosted relay support, and a native macOS `Agent Control.app` wrapper.
