using MediaBrowser.Common.Configuration;
using MediaBrowser.Common.Plugins;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Plugins;
using MediaBrowser.Model.Plugins;
using MediaBrowser.Model.Serialization;
using Microsoft.Extensions.DependencyInjection;

namespace NativeJelly.MovieGuide;

public sealed class Configuration : BasePluginConfiguration
{
    public ChannelRule[] Channels { get; set; } = [
        new() { Name = "’90s Action", Genre = "Action", Decade = 1990 },
        new() { Name = "Drama", Genre = "Drama" },
        new() { Name = "Comedy", Genre = "Comedy" },
        new() { Name = "Science Fiction", Genre = "Science Fiction" },
        new() { Name = "Movie Mix" },
        new() { Name = "Christmas Classics", Holiday = "Classics" },
        new() { Name = "Christmas Now", Holiday = "Now" },
        new() { Name = "Universal", Studio = "Universal Pictures" },
        new() { Name = "Warner Bros.", Studio = "Warner Bros. Pictures" },
        new() { Name = "Paramount", Studio = "Paramount Pictures" },
        new() { Name = "Columbia", Studio = "Columbia Pictures" },
        new() { Name = "20th Century", Studio = "20th Century Fox" },
        new() { Name = "Disney", Studio = "Walt Disney Pictures" },
        new() { Name = "Pixar", Studio = "Pixar" },
        new() { Name = "Marvel", Studio = "Marvel Studios" },
        new() { Name = "DreamWorks", Studio = "DreamWorks Pictures" },
        new() { Name = "A24", Studio = "A24" },
        new() { Name = "Blumhouse", Studio = "Blumhouse Productions" },
        new() { Name = "Lucasfilm", Studio = "Lucasfilm Ltd." }
    ];
}

public sealed class Plugin : BasePlugin<Configuration>, IHasWebPages
{
    public Plugin(IApplicationPaths paths, IXmlSerializer serializer) : base(paths, serializer)
    {
        Instance = this;
    }

    internal static Plugin Instance { get; private set; } = null!;
    public override string Name => "Movie Guide";
    public override Guid Id => new("b08ebe11-bc86-44a0-95cc-d783f45312a4");
    public override string Description => "Time-based movie channels from your library. Playback starts when you tune in.";

    public IEnumerable<PluginPageInfo> GetPages()
    {
        yield return new PluginPageInfo
        {
            Name = "MovieGuide",
            EmbeddedResourcePath = "NativeJelly.MovieGuide.Web.config.html"
        };
    }
}

public sealed class Services : IPluginServiceRegistrator
{
    public void RegisterServices(IServiceCollection services, IServerApplicationHost host)
        => services.AddSingleton<GuideService>();
}
