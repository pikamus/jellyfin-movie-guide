using Jellyfin.Api.Extensions;
using MediaBrowser.Controller.Library;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace NativeJelly.MovieGuide;

[ApiController]
[Route("MovieGuide")]
[Authorize]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class GuideController(IUserManager users) : ControllerBase
{
    // Capability discovery must never wake the library, including on Home refreshes.
    [HttpGet("Status")]
    public IActionResult Status() => Ok(new { Version = 1 });

    [HttpGet("Schedule")]
    public async Task<IActionResult> Schedule(CancellationToken cancel)
    {
        var user = users.GetUserById(User.GetUserId());
        if (user is null) return Unauthorized();
        var guide = HttpContext.RequestServices.GetRequiredService<GuideService>();
        var lineup = await guide.GetAsync(user, cancel).ConfigureAwait(false);
        if (lineup is null) return StatusCode(503);
        var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        return Ok(new { NowMs = now, Channels = lineup.Select(channel => channel.At(now)).OfType<Row>().ToArray() });
    }

    [HttpGet("Next")]
    public async Task<IActionResult> Next(int number, Guid after, CancellationToken cancel)
    {
        var user = users.GetUserById(User.GetUserId());
        if (user is null) return Unauthorized();
        if (number is < 901 or > 948 || after == Guid.Empty) return BadRequest();
        var guide = HttpContext.RequestServices.GetRequiredService<GuideService>();
        var lineup = await guide.GetAsync(user, cancel).ConfigureAwait(false);
        if (lineup is null) return StatusCode(503);
        var row = lineup.ElementAtOrDefault(number - 901)?.After(number, after);
        if (row is null) return NotFound();
        return Ok(new { NowMs = 0, Channels = new[] { row } });
    }

    [AllowAnonymous]
    [HttpGet]
    public IActionResult Page() => Request.Path.Value?.EndsWith('/') == true
        ? Asset("index.html", "text/html; charset=utf-8")
        : LocalRedirect("~/MovieGuide/");

    [AllowAnonymous]
    [HttpGet("guide.js")]
    public IActionResult Script() => Asset("guide.js", "text/javascript; charset=utf-8");

    [AllowAnonymous]
    [HttpGet("guide.css")]
    public IActionResult Style() => Asset("guide.css", "text/css; charset=utf-8");

    [AllowAnonymous]
    [HttpGet("stations.json")]
    public IActionResult Stations() => Asset("stations.json", "application/json");

    private FileStreamResult Asset(string file, string contentType) =>
        File(typeof(Plugin).Assembly.GetManifestResourceStream("NativeJelly.MovieGuide.Web." + file)!, contentType);
}
