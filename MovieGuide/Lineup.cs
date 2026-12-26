namespace NativeJelly.MovieGuide;

public sealed class ChannelRule
{
    public string Name { get; set; } = "";
    public string Genre { get; set; } = "";
    public string Studio { get; set; } = "";
    public int Decade { get; set; }
    public string Holiday { get; set; } = "";
}

internal sealed record Film(Guid Id, string Name, long DurationMs, int Year, string[] Genres, string[] Studios, string Overview);
internal sealed record Slot(string Id, string Name, long StartMs, long EndMs, string Overview);
internal sealed record Row(string Name, int Number, IReadOnlyList<Slot> Programs)
{
    public IReadOnlyList<Slot> Previous { get; init; } = [];
}

// Stable across restarts and independent of the order returned by the library.
// A channel is a circular list of start times. There are no per-channel timers.
internal sealed class Lineup
{
    private readonly Film[] films;
    private readonly long[] starts;
    private readonly long cycle;
    private readonly string name;
    private readonly int number;

    public Lineup(ChannelRule rule, int number, IEnumerable<Film> library)
    {
        this.number = number;
        name = rule.Name.Trim();
        var genre = rule.Genre?.Trim() ?? "";
        var studio = rule.Studio?.Trim() ?? "";
        films = library.Where(movie => movie.DurationMs >= 60_000
                && (studio.Length == 0 || movie.Studios.Contains(studio, StringComparer.OrdinalIgnoreCase))
                && MatchesHoliday(rule.Holiday, movie)
                && (rule.Decade == 0 || movie.Year >= rule.Decade && movie.Year < rule.Decade + 10)
                && (genre.Length == 0 || movie.Genres.Contains(genre, StringComparer.OrdinalIgnoreCase)))
            .OrderBy(movie => ShuffleKey(name, movie.Id)).ThenBy(movie => movie.Id).ToArray();
        starts = new long[films.Length];
        for (int i = 0; i < films.Length; i++)
        {
            starts[i] = cycle;
            cycle = checked(cycle + films[i].DurationMs);
        }
    }

    // A passing mention in a plot summary isn't enough to make a Christmas movie.
    // Keep the two eras disjoint and match familiar exceptions by title AND year.
    internal static bool MatchesHoliday(string? holiday, Film movie)
    {
        if (string.IsNullOrEmpty(holiday)) return true;
        if (movie.Year <= 0 || holiday != (movie.Year <= 2004 ? "Classics" : "Now")) return false;
        var title = movie.Name.Trim().ToLowerInvariant();
        return title.Contains("christmas") || title.Contains("the santa clause")
            || title.Contains("grinch") || (title, movie.Year) is
                ("it's a wonderful life" or "it’s a wonderful life", 1946)
                or ("gremlins", 1984) or ("scrooged" or "die hard", 1988)
                or ("home alone" or "die hard 2", 1990)
                or ("home alone 2: lost in new york", 1992)
                or ("mixed nuts" or "the ref", 1994) or ("jingle all the way", 1996)
                or ("the family man", 2000) or ("elf" or "love actually", 2003)
                or ("the polar express", 2004) or ("the family stone", 2005)
                or ("the holiday", 2006) or ("krampus", 2015)
                or ("violent night", 2022) or ("the holdovers" or "the sacrifice game" or "exmas", 2023)
                or ("red one" or "dear santa" or "terrifier 3", 2024) or ("oh. what. fun.", 2025);
    }

    private static uint ShuffleKey(string name, Guid id)
    {
        // FNV-1a is only used to permute titles, never for identity or access control.
        uint value = 2166136261;
        foreach (char c in name) value = unchecked((value ^ c) * 16777619);
        Span<byte> bytes = stackalloc byte[16];
        id.TryWriteBytes(bytes);
        foreach (byte b in bytes) value = unchecked((value ^ b) * 16777619);
        return value;
    }

    // Relative times from the end of the queued film. The library query
    // yields each film once, even when it has multiple matching studios.
    public Row? After(int channel, Guid after)
    {
        if (number != channel) return null;
        var index = Array.FindIndex(films, film => film.Id == after);
        if (index < 0) return null;
        var slots = new List<Slot>(8);
        long start = 0;
        for (int i = 0; i < 8; i++)
        {
            index = (index + 1) % films.Length;
            var film = films[index];
            var end = start + film.DurationMs;
            slots.Add(new Slot(film.Id.ToString("N"), film.Name, start, end, ""));
            start = end;
        }
        return new Row(name, number, slots);
    }

    public Row? At(long now)
    {
        if (cycle == 0) return null;
        long phase = (now + ShuffleKey(name, Guid.Empty)) % cycle;
        int i = Array.BinarySearch(starts, phase);
        if (i < 0) i = ~i - 1;
        long start = now - phase + starts[i];
        // The grid starts on a half-hour boundary. Fill its elapsed portion
        // independently of Programs, whose first slot must stay the live film.
        var previous = new List<Slot>();
        int cursor = i;
        for (long end = start; end > now - 30 * 60_000L && previous.Count < 30;)
        {
            cursor = (cursor + films.Length - 1) % films.Length;
            var prior = films[cursor];
            previous.Add(new Slot("", prior.Name, end - prior.DurationMs, end, ""));
            end -= prior.DurationMs;
        }
        previous.Reverse();
        var slots = new List<Slot>();
        do
        {
            var film = films[i];
            long end = start + film.DurationMs;
            slots.Add(new Slot(film.Id.ToString("N"), film.Name, start, end, film.Overview));
            start = end;
            i = (i + 1) % films.Length;
        } while (start < now + 12 * 60 * 60 * 1000L && slots.Count < 48);
        return new Row(name, number, slots) { Previous = previous };
    }
}
