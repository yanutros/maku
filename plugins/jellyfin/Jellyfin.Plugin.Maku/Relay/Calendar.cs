using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.Maku.Configuration;

namespace Jellyfin.Plugin.Maku.Relay;

/// <summary>Ce que le calendrier répond à une demande.</summary>
/// <param name="Status">Statut HTTP à rendre.</param>
/// <param name="Json">La réponse, en JSON.</param>
public sealed record CalendarAnswer(int Status, string Json);

/// <summary>
/// Calendrier des sorties : ce que Radarr et Sonarr attendent, en lecture seule, pour tout utilisateur du serveur
/// (le même que celui de Maku Server, « server/src/calendar.rs »).
/// <para>
/// Les clés d'API de Radarr et de Sonarr donnent tous les droits sur eux : elles restent dans les réglages du plugin.
/// Le plugin n'expose ni leur API ni leurs réglages, seulement une liste nettoyée : titre, date, affiche (son adresse
/// publique), numéro d'épisode, et si le fichier est déjà là. Ni chemin de dossier, ni profil, ni adresse interne.
/// </para>
/// </summary>
public sealed class Calendar
{
    /// <summary>Plage la plus longue qu'on puisse demander, en jours (un mois affiché, et sa marge).</summary>
    public const int MaxDays = 100;

    /// <summary>Plages gardées en mémoire ; au-delà, le cache repart de zéro.</summary>
    private const int MaxEntries = 64;

    /// <summary>Taille maximale d'une réponse de Radarr ou de Sonarr.</summary>
    private const int MaxAnswer = 32 * 1024 * 1024;

    /// <summary>Une réponse sert cinq minutes à tous les utilisateurs : Radarr et Sonarr ne sont pas interrogés à chaque visite.</summary>
    private static readonly TimeSpan Fresh = TimeSpan.FromMinutes(5);

    private static readonly TimeSpan Patience = TimeSpan.FromSeconds(20);

    private readonly object _lock = new();
    private readonly Dictionary<string, (DateTime At, string Json)> _cache = [];

    /// <summary>Gets l'instance partagée par tous les appels.</summary>
    public static Calendar Shared { get; } = new();

    /// <summary>
    /// Un service interrogé avec une clé d'API : son adresse et sa clé vont ensemble. La clé ne contient que des
    /// lettres, des chiffres et des tirets : elle part dans un en-tête.
    /// </summary>
    /// <param name="url">Adresse saisie par l'administrateur.</param>
    /// <param name="key">Clé d'API saisie par l'administrateur.</param>
    /// <returns>L'adresse nettoyée et la clé, ou null si le service n'est pas réglé.</returns>
    public static (string Base, string Key)? Service(string? url, string? key)
    {
        var address = RelayRules.CleanBase(url);
        var k = (key ?? string.Empty).Trim();
        var valid = k.Length is > 0 and <= 256 && k.All(c => char.IsAsciiLetterOrDigit(c) || c == '-' || c == '_');
        return address.Length > 0 && valid ? (address, k) : null;
    }

    /// <summary>Le calendrier est-il proposé (Radarr, Sonarr ou les deux sont réglés) ?</summary>
    /// <param name="config">Réglages du plugin.</param>
    /// <returns>Vrai s'il l'est.</returns>
    public static bool Ready(PluginConfiguration config)
        => Service(config.RadarrUrl, config.RadarrApiKey) is not null || Service(config.SonarrUrl, config.SonarrApiKey) is not null;

    /// <summary>Le jour d'une date « AAAA-MM-JJ », ou null si elle n'en est pas une.</summary>
    /// <param name="date">La date.</param>
    /// <returns>Le jour.</returns>
    public static DateOnly? Day(string? date)
        => date is { Length: 10 } && DateOnly.TryParseExact(date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : null;

    /// <summary>Un film de Radarr, à sa date de sortie numérique, si elle tombe dans la plage.</summary>
    /// <param name="m">Le film, tel que Radarr le rend.</param>
    /// <param name="first">Premier jour demandé.</param>
    /// <param name="last">Dernier jour demandé.</param>
    /// <returns>Ce que Maku en reçoit, ou null.</returns>
    public static JsonObject? Movie(JsonElement m, DateOnly first, DateOnly last)
    {
        var release = Text(m, "digitalRelease");
        var day = release is { Length: >= 10 } ? release[..10] : null;
        var title = Text(m, "title");
        if (Day(day) is not { } d || d < first || d > last || string.IsNullOrEmpty(title))
        {
            return null;
        }

        return new JsonObject
        {
            ["kind"] = "movie",
            ["title"] = title,
            ["year"] = Positive(m, "year"),
            ["date"] = day,
            ["poster"] = Poster(m),
            ["tmdbId"] = Positive(m, "tmdbId"),
            ["runtime"] = Positive(m, "runtime"),
            ["available"] = Flag(m, "hasFile"),
        };
    }

    /// <summary>Un épisode de Sonarr, à son heure de diffusion.</summary>
    /// <param name="e">L'épisode, tel que Sonarr le rend (avec sa série).</param>
    /// <returns>Ce que Maku en reçoit, ou null.</returns>
    public static JsonObject? Episode(JsonElement e)
    {
        var at = Text(e, "airDateUtc");
        if (at is not { Length: >= 19 and <= 32 } || Day(at[..10]) is null || e.ValueKind != JsonValueKind.Object)
        {
            return null;
        }

        var series = e.TryGetProperty("series", out var s) && s.ValueKind == JsonValueKind.Object ? s : default;
        var title = Text(series, "title");
        var season = Whole(e, "seasonNumber");
        var number = Whole(e, "episodeNumber");
        if (string.IsNullOrEmpty(title) || season is null || number is null)
        {
            return null;
        }

        var finale = Text(e, "finaleType");
        var name = Text(e, "title");
        return new JsonObject
        {
            ["kind"] = "episode",
            ["title"] = title,
            ["year"] = Positive(series, "year"),
            ["date"] = at,
            ["poster"] = Poster(series),
            ["tmdbId"] = Positive(series, "tmdbId"),
            ["tvdbId"] = Positive(series, "tvdbId"),
            ["runtime"] = Positive(e, "runtime") ?? Positive(series, "runtime"),
            ["available"] = Flag(e, "hasFile"),
            ["season"] = season,
            ["episode"] = number,
            ["episodeTitle"] = string.IsNullOrEmpty(name) || name == "TBA" ? null : name,
            ["finale"] = finale is "season" or "series" or "midseason" ? finale : null,
        };
    }

    /// <summary>Les sorties du « start » au « end » (dates « AAAA-MM-JJ », bornes comprises).</summary>
    /// <param name="http">Client HTTP (il ne suit pas les redirections : la clé ne part pas ailleurs).</param>
    /// <param name="config">Réglages du plugin.</param>
    /// <param name="start">Premier jour.</param>
    /// <param name="end">Dernier jour.</param>
    /// <param name="cancel">Annulation.</param>
    /// <returns>Le statut et la réponse.</returns>
    public async Task<CalendarAnswer> List(HttpClient http, PluginConfiguration config, string? start, string? end, CancellationToken cancel)
    {
        var radarr = Service(config.RadarrUrl, config.RadarrApiKey);
        var sonarr = Service(config.SonarrUrl, config.SonarrApiKey);
        if (radarr is null && sonarr is null)
        {
            return Error(404, "not found");
        }

        if (string.IsNullOrEmpty(start) || string.IsNullOrEmpty(end))
        {
            return Error(400, "start and end are required");
        }

        if (Day(start) is not { } first || Day(end) is not { } last)
        {
            return Error(400, "dates must be YYYY-MM-DD");
        }

        if (last < first || last.DayNumber - first.DayNumber > MaxDays)
        {
            return Error(400, "invalid range");
        }

        // Les réglages font partie de la clé : une adresse changée ne ressert pas l'ancienne réponse.
        var cacheKey = string.Join('\n', start, end, radarr?.Base, sonarr?.Base);
        lock (_lock)
        {
            if (_cache.TryGetValue(cacheKey, out var kept) && DateTime.UtcNow - kept.At < Fresh)
            {
                return new CalendarAnswer(200, kept.Json);
            }
        }

        // Un jour de marge de chaque côté : un épisode diffusé tard le soir en temps universel est déjà le lendemain
        // pour certains, et l'inverse. Maku range chaque épisode dans son jour à lui.
        var range = "start=" + Uri.EscapeDataString(first.AddDays(-1).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) + "T00:00:00Z")
            + "&end=" + Uri.EscapeDataString(last.AddDays(1).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) + "T23:59:59Z");
        var moviesTask = radarr is { } r ? Fetch(http, r, range, cancel) : Task.FromResult<JsonDocument?>(null);
        var episodesTask = sonarr is { } so ? Fetch(http, so, range + "&includeSeries=true", cancel) : Task.FromResult<JsonDocument?>(null);
        using var movies = await moviesTask.ConfigureAwait(false);
        using var episodes = await episodesTask.ConfigureAwait(false);
        var radarrDown = radarr is not null && movies is null;
        var sonarrDown = sonarr is not null && episodes is null;
        if ((radarr is null || radarrDown) && (sonarr is null || sonarrDown))
        {
            return Error(502, "radarr and sonarr unreachable");
        }

        var items = new List<JsonObject>();
        if (movies is not null)
        {
            items.AddRange(movies.RootElement.EnumerateArray().Select(m => Movie(m, first, last)).OfType<JsonObject>());
        }

        if (episodes is not null)
        {
            items.AddRange(episodes.RootElement.EnumerateArray().Select(Episode).OfType<JsonObject>());
        }

        // Un des deux ne répond pas : l'autre est rendu quand même, et Maku le dit.
        var missing = new JsonArray();
        if (radarrDown)
        {
            missing.Add("radarr");
        }

        if (sonarrDown)
        {
            missing.Add("sonarr");
        }

        var sorted = new JsonArray(items.OrderBy(i => i["date"]!.GetValue<string>(), StringComparer.Ordinal).ToArray<JsonNode?>());
        var json = new JsonObject { ["items"] = sorted, ["missing"] = missing }.ToJsonString();
        if (!radarrDown && !sonarrDown)
        {
            lock (_lock)
            {
                if (_cache.Count >= MaxEntries)
                {
                    _cache.Clear();
                }

                _cache[cacheKey] = (DateTime.UtcNow, json);
            }
        }

        return new CalendarAnswer(200, json);
    }

    /// <summary>Le calendrier d'un des deux services (une liste), ou null s'il ne répond pas.</summary>
    private static async Task<JsonDocument?> Fetch(HttpClient http, (string Base, string Key) service, string query, CancellationToken cancel)
    {
        using var patience = CancellationTokenSource.CreateLinkedTokenSource(cancel);
        patience.CancelAfter(Patience);
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, service.Base + "/api/v3/calendar?" + query);
            request.Headers.TryAddWithoutValidation("X-Api-Key", service.Key);
            request.Headers.TryAddWithoutValidation("Accept", "application/json");
            using var response = await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, patience.Token).ConfigureAwait(false);
            if (!response.IsSuccessStatusCode || response.Content.Headers.ContentLength > MaxAnswer)
            {
                return null;
            }

            using var copy = new MemoryStream();
            var stream = await response.Content.ReadAsStreamAsync(patience.Token).ConfigureAwait(false);
            await using (stream.ConfigureAwait(false))
            {
                var buffer = new byte[81920];
                int read;
                while ((read = await stream.ReadAsync(buffer, patience.Token).ConfigureAwait(false)) > 0)
                {
                    copy.Write(buffer, 0, read);
                    if (copy.Length > MaxAnswer)
                    {
                        return null;
                    }
                }
            }

            var document = JsonDocument.Parse(copy.ToArray());
            if (document.RootElement.ValueKind != JsonValueKind.Array)
            {
                document.Dispose();
                return null;
            }

            return document;
        }
        catch (Exception e) when (e is HttpRequestException or OperationCanceledException or JsonException or IOException)
        {
            // L'appel de Maku annulé remonte ; un service trop lent ou en panne compte comme absent.
            cancel.ThrowIfCancellationRequested();
            return null;
        }
    }

    private static CalendarAnswer Error(int status, string message)
        => new(status, new JsonObject { ["error"] = message }.ToJsonString());

    private static string? Text(JsonElement e, string name)
        => e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    private static long? Whole(JsonElement e, string name)
        => e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt64(out var n) ? n : null;

    private static long? Positive(JsonElement e, string name)
        => Whole(e, name) is { } n and > 0 ? n : null;

    private static bool Flag(JsonElement e, string name)
        => e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.True;

    /// <summary>L'adresse publique de l'affiche (celle de TMDB ou de TheTVDB), jamais celle de Radarr ou de Sonarr.</summary>
    private static string? Poster(JsonElement e)
    {
        if (e.ValueKind != JsonValueKind.Object || !e.TryGetProperty("images", out var images) || images.ValueKind != JsonValueKind.Array)
        {
            return null;
        }

        foreach (var image in images.EnumerateArray())
        {
            if (Text(image, "coverType") == "poster")
            {
                var url = Text(image, "remoteUrl");
                return url is { Length: <= 500 } && url.StartsWith("https://", StringComparison.Ordinal) ? url : null;
            }
        }

        return null;
    }
}
