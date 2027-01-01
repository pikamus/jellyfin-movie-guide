# Movie Guide

Create cable-style movie channels from your Jellyfin library and join a film
at its current position in [Native Jelly](https://github.com/sostk/native-jelly)
or a browser. The plugin calculates the schedule on demand. No video runs
until a viewer tunes in.

## Build and install

From this repository's root, build against Jellyfin Server 12.4 with the .NET 10 SDK.
Set JellyfinDir to the directory containing the server assemblies.

```sh
dotnet build MovieGuide -c Release -p:JellyfinDir=/usr/lib/jellyfin
```

Install just `MovieGuide/bin/Release/net10.0/NativeJelly.MovieGuide.dll` inside a new
`NativeJelly.MovieGuide_1.4.2.0` folder under Jellyfin's plugins directory and restart Jellyfin.
For Debian packages the default plugins directory is `/var/lib/jellyfin/plugins`.
For containers use the mounted `/config/plugins` directory.

## Optional Movie Guide button in Jellyfin Web and Desktop

With the server plugin installed, run this from the repository root on the
server with Python 3.9 or newer. Adjust the web directory for your installation.

```sh
sudo python3 WebMenu/install.py /usr/share/jellyfin/web
```

The installer saves the original index in a sibling `movie-guide-backups`
directory, adds a versioned local script and updates only the index hook.
Reopen Desktop or hard-refresh Web. Sign in to the same server, choose
**Movie Guide** beside Favorites (a grid icon on narrow screens), then
**Join live**. In the LG app's TV layout, navigate to Movie Guide beside Search. Use
Left/Right for films, Up/Down for channels, OK to join a live film and
Back to leave the guide. When you exit a movie started from the guide
with Back, the guide reopens on that channel. Up from the first channel
reaches Now.
The guide uses the current player, including Desktop's MPV.
Up Next uses a closing Outro segment when available or the last 30 seconds.
Tested with Web 12.4 and Jellyfin Desktop 2.0.0-dev on Windows. Clients
with a bundled web interface may not load the server's changes.

Web package upgrades can replace the page. Rerun the installer after an
upgrade. To remove the hook while keeping later page edits, run
`sudo python3 WebMenu/install.py /usr/share/jellyfin/web --remove`.
Old versioned scripts remain on disk for cached pages. The standalone
guide and Native Jelly do not need this customization.

## Using the guide

Edit the channels in Dashboard → Plugins → Movie Guide. Open Live TV in Native Jelly
or visit `/MovieGuide/` under the server base URL. The browser page requires same-origin
Jellyfin Web, framing permission and a working WebSocket session.

Configure up to 48 channels. Genre and studio each match one complete
library metadata value, ignoring case. All nonempty filters must match.
Existing installations keep their saved rules. To add a studio, use the
channel name and studio value from the defaults in `Plugin.cs`.

The Seasonal selector limits a channel to Christmas films through 2004 or from
2005 onward. It matches English title keywords and selected title/year pairs.
Both groups include films for adults. The viewer's library permissions apply.
Use the names Christmas Classics and Christmas Now for their tree and bow logos.
The browser uses this repository's `assets/icons/stations.json`. Native Jelly
ships its own copy. Studio channels use plain text in the same typeface.
Matching uses the channel name, ignoring case. Custom channels keep their name and number.

The authenticated Status endpoint advertises the plugin. Schedule builds a per-viewer
lineup on demand, invalidated by library or permission changes and cached for up to
30 minutes. Cached reads bypass the two build slots. Concurrent requests for
the same viewer, configuration, policy and generation share one build.
The plugin compares Jellyfin's current permissions, preferences and parental
ratings again before returning a lineup. A change during a read can yield
HTTP 503. This relies on the user data and library events Jellyfin exposes.
Channels loop in a deterministic order and use the server clock. Changing
the library, permissions or channel rules can change the current movie. Empty channels
are omitted. A selection joins the current movie at its elapsed position and queues
upcoming films. When three or fewer remain, the client requests up to eight
more from the authenticated Next endpoint using the channel number and last
queued film ID. Next returns times relative to the end of that film. Web
splits batches before repeats and follows the actual playlist entry when
Next skips a film. If the last film ends naturally during a pending refill,
the browser allows up to 15 seconds for a handoff in the same idle Web
session. A Stop report alone never authorizes a new play command.
Native Jelly keeps a pending refill until it answers or the viewer leaves
the channel. If a channel changes or the server stays
unreachable the queue can run out. Reopen the guide to tune again.
The guide shows recently ended movies back to the half-hour mark as non-selectable entries.
Native Jelly shows station art during initial loading for up to eight seconds.
Pause or use the remote to reveal playback controls. The browser uses
Jellyfin Web's own controls once playback starts.

Browser refill is tested with Jellyfin Web 12.4. While tuned, the guide
observes the embedded client's playback reports and restores its original
methods on detachment. It needs playback session IDs, playlist entry IDs
and queue updates. The optional menu also supports Direct Play reports with
an empty play ID when the session and queue entries match. In that case
it cannot restart a drained queue. If these reports are missing or disagree, automatic
refill stops. A successful command response alone does not confirm that the
player accepted the entries. The Web command API cannot conditionally append
to a specific queue, so a queue change after dispatch can still race delivery.
Native Jelly uses its own queue and does not require Jellyfin Web.

Later movies start at the beginning. Stop and retune to rejoin live after pausing.
Normal Jellyfin watch history and possible transcoding apply. No background channel streams run.

## Local regression checks

From the repository root run `dotnet run --project MovieGuide.Tests`
and `node --test MovieGuide.Tests/queue.test.js`. Neither test needs a
Jellyfin account or a running server.

## License

Derived from [Native Jelly](https://github.com/pikamus/native-jelly/commit/5323b08478269917ca0a3019a4fb13a390847335). See [LICENSE](LICENSE) for the GNU GPL v3.
