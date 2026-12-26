using NativeJelly.MovieGuide;

using var cache = new LineupCache<int>();
using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
var token = timeout.Token;
var cached = await cache.GetAsync(1, () => [], token);
using var busy = new ManualResetEventSlim();
using var release = new ManualResetEventSlim();
Lineup[] Block()
{
    busy.Set();
    release.Wait(token);
    return [];
}
Lineup[] Unexpected() => throw new Exception("Unexpected duplicate build");

var owner = Task.Run(() => cache.GetAsync(2, Block, token));
busy.Wait(token);
var waiter = cache.GetAsync(2, Unexpected, token);
using var stop = new CancellationTokenSource();
var cancelled = cache.GetAsync(2, Unexpected, stop.Token);
stop.Cancel();
try { await cancelled; throw new Exception("Ignored waiter cancellation"); }
catch (OperationCanceledException) { }

// A different cold viewer can build, and even with both permits taken a
// cached request completes before the test releases either blocked read.
busy.Reset();
var other = Task.Run(() => cache.GetAsync(3, Block, token));
busy.Wait(token);
if (!ReferenceEquals(cached, await cache.GetAsync(1, Unexpected, token))) throw new Exception("Lost cache hit");
release.Set();
await other;
if (!ReferenceEquals(await owner, await waiter)) throw new Exception("Did not coalesce requests");
try { await cache.GetAsync(4, () => throw new IOException(), token); }
catch (IOException) { }
await cache.GetAsync(4, () => [], token);
// A waiter must retry if the owner cancels after building.
using var ownerCancel = new CancellationTokenSource();
busy.Reset();
release.Reset();
var abandoned = Task.Run(() => cache.GetAsync(5, Block, ownerCancel.Token));
busy.Wait(token);
var retry = cache.GetAsync(5, () => [], token);
ownerCancel.Cancel();
release.Set();
try { await abandoned; throw new Exception("Owner ignored cancellation"); }
catch (OperationCanceledException) { }
await retry;

// The seventeenth key is refused admission. Existing waiters still share its result.
using var full = new LineupCache<int>();
for (int i = 0; i < 16; i++) await full.GetAsync(i, () => [], token);
busy.Reset();
release.Reset();
var overflow = Task.Run(() => full.GetAsync(16, Block, token));
busy.Wait(token);
var waiting = full.GetAsync(16, Unexpected, token);
release.Set();
if (!ReferenceEquals(await overflow, await waiting)) throw new Exception("Lost uncached result");
Console.WriteLine("Cache hit, independent builds, full-cache coalescing, cancellation and retry passed.");
