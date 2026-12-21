using System;
using System.Collections.Generic;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.Maku.Configuration;
using Jellyfin.Plugin.Maku.Relay;
using Xunit;

namespace Jellyfin.Plugin.Maku.Tests;

/// <summary>
/// Le calendrier des sorties : les clés de Radarr et de Sonarr donnent tous les droits sur eux. Elles ne partent qu'à
/// leur service, et rien de ce qu'ils savent du serveur (dossiers, profils, adresses internes) ne revient à Maku.
/// </summary>
public class CalendarTests
{
    private const string RadarrKey = "cle-radarr_1";
    private const string SonarrKey = "cle-sonarr_2";

    private const string Movies = """
        [
          {"title":"Les Vents d'Ardoise","year":2026,"tmdbId":101,"runtime":118,"hasFile":true,
           "digitalRelease":"2026-11-03T00:00:00Z","path":"/films/Les Vents d'Ardoise","qualityProfileId":4,"rootFolderPath":"/films",
           "images":[{"coverType":"fanart","remoteUrl":"https://images.example/fond.jpg"},
                     {"coverType":"poster","url":"/MediaCover/1/poster.jpg","remoteUrl":"https://images.example/affiche.jpg"}]},
          {"title":"Hors plage","digitalRelease":"2026-12-25T00:00:00Z"},
          {"title":"Sans date numérique","inCinemas":"2026-11-04T00:00:00Z"},
          {"title":"","digitalRelease":"2026-11-04T00:00:00Z"}
        ]
        """;

    private const string Episodes = """
        [
          {"seasonNumber":2,"episodeNumber":5,"title":"Aurore","airDateUtc":"2026-11-02T08:00:00Z","hasFile":false,"finaleType":"season",
           "series":{"title":"Station Polaris","year":2024,"tvdbId":202,"tmdbId":303,"runtime":45,"path":"/series/Station Polaris",
                     "images":[{"coverType":"poster","remoteUrl":"http://192.168.1.10:8989/MediaCover/2/poster.jpg"}]}},
          {"seasonNumber":1,"episodeNumber":1,"title":"TBA","airDateUtc":"2026-11-06T19:00:00Z","finaleType":"inconnu",
           "series":{"title":"Terminus Sud"}},
          {"seasonNumber":1,"episodeNumber":2,"airDateUtc":"2026-11-06T19:00:00Z","series":{}},
          {"seasonNumber":1,"title":"Sans numéro","airDateUtc":"2026-11-06T19:00:00Z","series":{"title":"Terminus Sud"}},
          {"seasonNumber":1,"episodeNumber":3,"airDateUtc":"bientôt","series":{"title":"Terminus Sud"}}
        ]
        """;

    /// <summary>Faux Radarr et faux Sonarr : retiennent chaque appel (adresse et clé reçue).</summary>
    private sealed class FakeArr : HttpMessageHandler
    {
        public List<(string Url, string? Key)> Calls { get; } = [];

        public HttpStatusCode Radarr { get; set; } = HttpStatusCode.OK;

        public HttpStatusCode Sonarr { get; set; } = HttpStatusCode.OK;

        public string RadarrBody { get; set; } = Movies;

        /// <summary>Gets or sets a value indicating whether la réponse n'annonce pas sa taille.</summary>
        public bool Unsized { get; set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var url = request.RequestUri!.ToString();
            lock (Calls)
            {
                Calls.Add((url, request.Headers.TryGetValues("X-Api-Key", out var values) ? string.Join(",", values) : null));
            }

            var radarr = request.RequestUri.Host == "radarr.invalid";
            var body = radarr ? RadarrBody : Episodes;
            return Task.FromResult(new HttpResponseMessage(radarr ? Radarr : Sonarr) { Content = Unsized ? new Stream(body) : new StringContent(body) });
        }

        /// <summary>Un corps envoyé sans « Content-Length ».</summary>
        private sealed class Stream(string body) : HttpContent
        {
            protected override Task SerializeToStreamAsync(System.IO.Stream stream, TransportContext? context)
                => stream.WriteAsync(System.Text.Encoding.UTF8.GetBytes(body)).AsTask();

            protected override bool TryComputeLength(out long length)
            {
                length = 0;
                return false;
            }
        }
    }

    private static PluginConfiguration Config(bool radarr = true, bool sonarr = true) => new()
    {
        RadarrUrl = radarr ? "http://radarr.invalid:7878/" : string.Empty,
        RadarrApiKey = radarr ? RadarrKey : string.Empty,
        SonarrUrl = sonarr ? "http://sonarr.invalid:8989" : string.Empty,
        SonarrApiKey = sonarr ? SonarrKey : string.Empty,
    };

    private static Task<CalendarAnswer> Week(Calendar calendar, HttpClient http, PluginConfiguration config)
        => calendar.List(http, config, "2026-11-02", "2026-11-08", CancellationToken.None);

    [Fact]
    public async Task Films_et_episodes_de_la_plage_nettoyes_et_ranges_par_date()
    {
        var arr = new FakeArr();
        using var http = new HttpClient(arr);
        var answer = await Week(new Calendar(), http, Config());
        Assert.Equal(200, answer.Status);
        using var json = JsonDocument.Parse(answer.Json);
        var items = json.RootElement.GetProperty("items");
        Assert.Equal(0, json.RootElement.GetProperty("missing").GetArrayLength());
        // Sans titre, sans numéro, sans date lisible ou hors de la plage : pas dans la liste.
        Assert.Equal(3, items.GetArrayLength());

        var episode = items[0];
        Assert.Equal("episode", episode.GetProperty("kind").GetString());
        Assert.Equal("Station Polaris", episode.GetProperty("title").GetString());
        Assert.Equal("2026-11-02T08:00:00Z", episode.GetProperty("date").GetString());
        Assert.Equal(2, episode.GetProperty("season").GetInt32());
        Assert.Equal(5, episode.GetProperty("episode").GetInt32());
        Assert.Equal("Aurore", episode.GetProperty("episodeTitle").GetString());
        Assert.Equal("season", episode.GetProperty("finale").GetString());
        Assert.Equal(45, episode.GetProperty("runtime").GetInt32());
        Assert.Equal(202, episode.GetProperty("tvdbId").GetInt32());
        Assert.False(episode.GetProperty("available").GetBoolean());
        // L'affiche servie par Sonarr lui-même (adresse interne) n'est pas rendue.
        Assert.Equal(JsonValueKind.Null, episode.GetProperty("poster").ValueKind);

        var movie = items[1];
        Assert.Equal("movie", movie.GetProperty("kind").GetString());
        Assert.Equal("Les Vents d'Ardoise", movie.GetProperty("title").GetString());
        Assert.Equal("2026-11-03", movie.GetProperty("date").GetString());
        Assert.Equal("https://images.example/affiche.jpg", movie.GetProperty("poster").GetString());
        Assert.Equal(101, movie.GetProperty("tmdbId").GetInt32());
        Assert.True(movie.GetProperty("available").GetBoolean());

        // Titre d'épisode pas encore connu et type de final inconnu : rien.
        Assert.Equal(JsonValueKind.Null, items[2].GetProperty("episodeTitle").ValueKind);
        Assert.Equal(JsonValueKind.Null, items[2].GetProperty("finale").ValueKind);
    }

    [Fact]
    public async Task Rien_du_serveur_ne_revient_et_chaque_cle_ne_part_qu_a_son_service()
    {
        var arr = new FakeArr();
        using var http = new HttpClient(arr);
        var answer = await Week(new Calendar(), http, Config());
        foreach (var secret in new[] { RadarrKey, SonarrKey, "/films", "/series", "rootFolder", "qualityProfile", "MediaCover", "192.168", "radarr.invalid", "sonarr.invalid" })
        {
            Assert.DoesNotContain(secret, answer.Json, StringComparison.OrdinalIgnoreCase);
        }

        Assert.Equal(2, arr.Calls.Count);
        foreach (var (url, key) in arr.Calls)
        {
            Assert.Equal(url.Contains("radarr.invalid", StringComparison.Ordinal) ? RadarrKey : SonarrKey, key);
            // La clé est dans un en-tête, jamais dans l'adresse ; seul le calendrier est lu, un jour de marge de chaque côté.
            Assert.DoesNotContain("cle-", url, StringComparison.Ordinal);
            Assert.Contains("/api/v3/calendar?start=2026-11-01T00%3A00%3A00Z&end=2026-11-09T23%3A59%3A59Z", url, StringComparison.Ordinal);
        }

        Assert.Contains(arr.Calls, c => c.Url.StartsWith("http://sonarr.invalid:8989/api/v3/calendar?", StringComparison.Ordinal) && c.Url.EndsWith("&includeSeries=true", StringComparison.Ordinal));
        Assert.Contains(arr.Calls, c => c.Url.StartsWith("http://radarr.invalid:7878/api/v3/calendar?", StringComparison.Ordinal) && !c.Url.Contains("includeSeries", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Une_reponse_sert_a_tous_pendant_cinq_minutes()
    {
        var arr = new FakeArr();
        using var http = new HttpClient(arr);
        var calendar = new Calendar();
        var first = await Week(calendar, http, Config());
        var second = await Week(calendar, http, Config());
        Assert.Equal(first.Json, second.Json);
        Assert.Equal(2, arr.Calls.Count);
        // Une autre plage, ou une adresse changée dans les réglages : nouvelle lecture.
        await calendar.List(http, Config(), "2026-11-09", "2026-11-15", CancellationToken.None);
        Assert.Equal(4, arr.Calls.Count);
        var moved = Config();
        moved.SonarrUrl = "http://sonarr.invalid:9999";
        await Week(calendar, http, moved);
        Assert.Equal(6, arr.Calls.Count);
    }

    [Fact]
    public async Task Un_service_en_panne_l_autre_est_rendu_et_la_reponse_n_est_pas_gardee()
    {
        var arr = new FakeArr { Sonarr = HttpStatusCode.InternalServerError };
        using var http = new HttpClient(arr);
        var calendar = new Calendar();
        var answer = await Week(calendar, http, Config());
        Assert.Equal(200, answer.Status);
        using var json = JsonDocument.Parse(answer.Json);
        Assert.Equal("sonarr", json.RootElement.GetProperty("missing")[0].GetString());
        Assert.Equal(1, json.RootElement.GetProperty("items").GetArrayLength());
        // Sonarr revenu : la visite suivante le relit.
        arr.Sonarr = HttpStatusCode.OK;
        using var again = JsonDocument.Parse((await Week(calendar, http, Config())).Json);
        Assert.Equal(0, again.RootElement.GetProperty("missing").GetArrayLength());
        Assert.Equal(3, again.RootElement.GetProperty("items").GetArrayLength());
    }

    [Fact]
    public async Task Les_deux_en_panne_ou_une_reponse_qui_n_est_pas_une_liste()
    {
        var arr = new FakeArr { Radarr = HttpStatusCode.Unauthorized, Sonarr = HttpStatusCode.BadGateway };
        using var http = new HttpClient(arr);
        Assert.Equal(502, (await Week(new Calendar(), http, Config())).Status);
        // Radarr seul, qui redirige vers sa page de connexion ou rend autre chose qu'une liste.
        foreach (var body in new[] { "{\"error\":\"Unauthorized\"}", "<html>", string.Empty })
        {
            var alone = new FakeArr { RadarrBody = body };
            using var client = new HttpClient(alone);
            Assert.Equal(502, (await Week(new Calendar(), client, Config(sonarr: false))).Status);
        }
    }

    [Fact]
    public async Task Un_seul_service_regle_suffit()
    {
        var arr = new FakeArr();
        using var http = new HttpClient(arr);
        var answer = await Week(new Calendar(), http, Config(radarr: false));
        using var json = JsonDocument.Parse(answer.Json);
        Assert.Equal(2, json.RootElement.GetProperty("items").GetArrayLength());
        Assert.Equal(0, json.RootElement.GetProperty("missing").GetArrayLength());
        Assert.Single(arr.Calls);
        Assert.StartsWith("http://sonarr.invalid:8989/", arr.Calls[0].Url, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData(null, "2026-11-08", 400)]
    [InlineData("2026-11-02", "", 400)]
    [InlineData("02/11/2026", "2026-11-08", 400)]
    [InlineData("2026-11-02T00:00:00Z", "2026-11-08", 400)]
    [InlineData("2026-13-02", "2026-11-08", 400)]
    [InlineData("2026-11-08", "2026-11-02", 400)]
    [InlineData("2026-01-01", "2026-12-31", 400)]
    [InlineData("2026-11-02", "2026-11-02", 200)]
    [InlineData("2026-08-01", "2026-11-09", 200)]
    public async Task Plages_refusees_sans_interroger_les_services(string? start, string? end, int status)
    {
        var arr = new FakeArr();
        using var http = new HttpClient(arr);
        var answer = await new Calendar().List(http, Config(), start, end, CancellationToken.None);
        Assert.Equal(status, answer.Status);
        Assert.Equal(status == 200 ? 2 : 0, arr.Calls.Count);
    }

    [Fact]
    public async Task Sans_reglage_pas_de_calendrier()
    {
        var arr = new FakeArr();
        using var http = new HttpClient(arr);
        Assert.False(Calendar.Ready(new PluginConfiguration()));
        Assert.Equal(404, (await Week(new Calendar(), http, new PluginConfiguration())).Status);
        Assert.Empty(arr.Calls);
        Assert.True(Calendar.Ready(Config(sonarr: false)));
        Assert.True(Calendar.Ready(Config(radarr: false)));
    }

    [Theory]
    [InlineData("http://radarr:7878", "abc123DEF", true)]
    [InlineData("https://radarr.example/radarr/", "a-b_c", true)]
    [InlineData("http://radarr:7878", "", false)]
    [InlineData("", "abc123", false)]
    [InlineData("radarr:7878", "abc123", false)]
    [InlineData("file:///etc/passwd", "abc123", false)]
    // Une clé qui casserait l'en-tête, ou qui n'en est pas une.
    [InlineData("http://radarr:7878", "abc\r\nX-Autre: 1", false)]
    [InlineData("http://radarr:7878", "abc def", false)]
    [InlineData("http://radarr:7878", "clé", false)]
    public void Adresse_et_cle_vont_ensemble(string url, string key, bool ready)
    {
        var service = Calendar.Service(url, key);
        Assert.Equal(ready, service is not null);
        if (service is { } s)
        {
            Assert.False(s.Base.EndsWith('/'));
        }
    }

    [Fact]
    public void Cle_trop_longue_refusee()
        => Assert.Null(Calendar.Service("http://radarr:7878", new string('a', 257)));

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Reponse_demesuree_ignoree(bool unsized)
    {
        // Un service qui rend 33 Mo, annoncés ou non : il compte comme absent, la mémoire du serveur n'est pas remplie.
        var arr = new FakeArr { RadarrBody = "[" + new string(' ', 33 * 1024 * 1024) + "]", Unsized = unsized };
        using var http = new HttpClient(arr);
        var answer = await Week(new Calendar(), http, Config());
        using var json = JsonDocument.Parse(answer.Json);
        Assert.Equal("radarr", json.RootElement.GetProperty("missing")[0].GetString());
    }
}
