using Microsoft.Extensions.Caching.Memory;

namespace NativeJelly.MovieGuide;

// Only misses consume a permit. Requests for the same key share one builder,
// so a burst from one viewer cannot occupy both slots on a small server.
internal sealed class LineupCache<TKey> : IDisposable where TKey : notnull
{
    private readonly MemoryCache cache = new(new MemoryCacheOptions { SizeLimit = 16 });
    private readonly Dictionary<TKey, TaskCompletionSource<Lineup[]?>> pending = [];
    private readonly SemaphoreSlim slots = new(2, 2);

    public async Task<Lineup[]> GetAsync(TKey key, Func<Lineup[]> build, CancellationToken cancel)
    {
        TaskCompletionSource<Lineup[]?> flight;
        while (true)
        {
            cancel.ThrowIfCancellationRequested();
            lock (pending)
            {
                if (cache.TryGetValue(key, out Lineup[]? saved) && saved != null) return saved;
                if (!pending.TryGetValue(key, out flight!))
                {
                    flight = new(TaskCreationOptions.RunContinuationsAsynchronously);
                    pending.Add(key, flight);
                    break;
                }
            }
            // A cancelled or failed owner leaves the next waiter free to retry.
            var shared = await flight.Task.WaitAsync(cancel).ConfigureAwait(false);
            cancel.ThrowIfCancellationRequested();
            if (shared != null) return shared;
        }

        // MemoryCache may refuse admission at capacity. Still deliver the built
        // lineup to all current waiters; null alone signals a retry.
        Lineup[]? completed = null;
        try
        {
            await slots.WaitAsync(cancel).ConfigureAwait(false);
            try
            {
                var result = build();
                cancel.ThrowIfCancellationRequested();
                cache.Set(key, result, new MemoryCacheEntryOptions
                {
                    Size = 1, AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(30)
                });
                completed = result;
                return result;
            }
            finally { slots.Release(); }
        }
        finally
        {
            lock (pending)
            {
                pending.Remove(key);
                flight.TrySetResult(completed);
            }
        }
    }

    public void Dispose()
    {
        cache.Dispose();
        slots.Dispose();
    }
}
