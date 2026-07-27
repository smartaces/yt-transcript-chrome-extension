# YouTube Transcript Exporter

A small Chrome extension for humans and computer-use agents that makes it easy to download YouTube video details and transcripts from watch pages.

The extension adds a large, visible button to YouTube video pages. Click it once and the extension will expand the video description, open the transcript panel, capture the video details and transcript, then download a Markdown file to your browser's default Downloads folder.

It can also run automatically when a YouTube watch page opens, if you enable that mode from the extension popup.

## What It Exports

Each export is saved as a Markdown file with a filename like:

```text
yt-details__VIDEO_ID__safe-video-title.md
```

The file includes:

- Video title
- Current URL
- Canonical YouTube watch URL
- Video ID
- Channel name, when detectable
- Publish date (`YYYY-MM-DD`), when detectable
- Upload date, only when it differs from the publish date
- Capture timestamp
- Expanded video description
- Transcript text with timestamps

## How It Works

On a YouTube watch page, the extension follows the visible page workflow:

1. Expands the video description.
2. Opens the transcript panel from the expanded description.
3. Reads the transcript rows rendered by YouTube.
4. Downloads one combined Markdown file.

## Publish Dates

The publish date is not reliably readable from the rendered page — the visible
text is localised and often relative ("3 weeks ago"). Instead the extension
refetches the canonical watch URL (same origin, so no extra permissions are
needed) and reads `publishDate` and `uploadDate` from the JSON embedded in that
response. The request is keyed to the video ID and runs in parallel with the
description capture, so it adds no wall-clock time to an export.

If that fetch fails or times out, the extension falls back to the page's
`<meta itemprop="datePublished">` microdata. If both fail the header records
`Published: unknown` rather than guessing, so an export never invents a date.

The extension does not use an API key, backend service, or remote server.

## Modes

### Manual Mode

Manual mode is the default.

Open a YouTube video and click:

```text
Click Here For Full Details + Transcript
```

### Auto Mode

Click the extension icon and turn on:

```text
Auto export watch pages
```

When enabled, the extension will visibly start an export after a randomized delay whenever a YouTube watch page opens. It shows on-screen status updates while it works.

## Installation

1. Open Chrome and go to:

```text
chrome://extensions
```

2. Enable **Developer mode**.
3. Click **Load unpacked**.
4. Select this extension folder.

After changing files, reload the extension from `chrome://extensions`.

## Important Notice

This project is experimental and provided for educational purposes only.

Use it at your own risk. You are responsible for how you use it, including respecting YouTube's terms, creator rights, copyright rules, and any applicable laws or policies.

This extension may break if YouTube changes its page layout or transcript UI.
