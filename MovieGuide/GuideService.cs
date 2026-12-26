using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using MediaBrowser.Controller.Dto;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Querying;
using System.Text.Json;

namespace NativeJelly.MovieGuide;

internal sealed class GuideService : IDisposable
{
    private readonly ILibraryManager library;
    private readonly IUserManager users;
    private readonly LineupCache<(Guid Viewer, Configuration Rules, int Generation, string Access)> cache = new();
    private int generation;

    public GuideService(ILibraryManager library, IUserManager users)
    {
        this.library = library;
        this.users = users;
        library.ItemAdded += LibraryChanged;
        library.ItemRemoved += LibraryChanged;
        library.ItemUpdated += LibraryChanged;
        users.OnUserUpdated += PermissionsChanged;
    }

    private void LibraryChanged(object? sender, ItemChangeEventArgs args)
    {
        if (args.Item is MediaBrowser.Controller.Entities.Movies.Movie or Folder)
            Interlocked.Increment(ref generation);
    }

    private void PermissionsChanged(object? sender, EventArgs args)
        => Interlocked.Increment(ref generation);

    // Compare the current user policy as well as listening for notifications.
    // Read only authorization inputs, never credentials or playback history.
    private static string Access(User user) => JsonSerializer.Serialize(new
    {
        user.MaxParentalRatingScore,
        user.MaxParentalRatingSubScore,
        Permissions = user.Permissions.OrderBy(p => p.Kind).Select(p => new { p.Kind, p.Value }),
        Preferences = user.Preferences.OrderBy(p => p.Kind).Select(p => new { p.Kind, p.Value })
    });

    public async Task<Lineup[]?> GetAsync(User user, CancellationToken cancel)
    {
        var config = Plugin.Instance.Configuration;
        int revision = Volatile.Read(ref generation);
        var access = Access(user);
        var key = (user.Id, config, revision, access);
        var result = await cache.GetAsync(key, () => Build(user, config, cancel), cancel).ConfigureAwait(false);

        // Do not return a snapshot invalidated while we waited for another builder.
        var current = users.GetUserById(user.Id);
        return current != null && Access(current) == access && ReferenceEquals(config, Plugin.Instance.Configuration)
            && revision == Volatile.Read(ref generation) ? result : null;
    }

    private Lineup[] Build(User user, Configuration config, CancellationToken cancel)
    {
        var rules = (config.Channels ?? []).Where(c => !string.IsNullOrWhiteSpace(c?.Name)).Take(48).ToArray();
        var films = new List<Film>();
        var roots = library.GetUserRootFolder().GetChildren(user, true, new InternalItemsQuery(user))
            .OfType<Folder>().Select(f => f.Id).ToArray();
        if (roots.Length > 0 && rules.Length > 0)
        {
            var query = new InternalItemsQuery(user)
            {
                Recursive = true,
                AncestorIds = roots,
                IncludeItemTypes = [BaseItemKind.Movie],
                IsVirtualItem = false,
                EnableTotalRecordCount = false,
                DtoOptions = new DtoOptions(false) { Fields = [ItemFields.Genres, ItemFields.Studios, ItemFields.Overview], EnableImages = false, EnableUserData = false }
            };
            foreach (var item in library.GetItemList(query))
            {
                cancel.ThrowIfCancellationRequested();
                if (item.RunTimeTicks is not long duration || duration < TimeSpan.TicksPerMinute) continue;
                var description = item.Overview ?? "";
                if (description.Length > 240) description = description[..237] + "…";
                films.Add(new Film(item.Id, item.Name, duration / TimeSpan.TicksPerMillisecond,
                    item.ProductionYear ?? 0, item.Genres, item.Studios, description));
            }
        }

        return rules.Select((rule, i) => new Lineup(rule, 901 + i, films)).ToArray();
    }

    public void Dispose()
    {
        library.ItemAdded -= LibraryChanged;
        library.ItemRemoved -= LibraryChanged;
        library.ItemUpdated -= LibraryChanged;
        users.OnUserUpdated -= PermissionsChanged;
        cache.Dispose();
    }
}
