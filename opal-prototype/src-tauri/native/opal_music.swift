import Foundation
import MusicKit

private struct CatalogSong: Codable, Sendable {
    let id: String
    let title: String
    let artistName: String
    let durationMs: Int64
    let artworkUrl: String?
    let storefront: String
    let canonicalUrl: String?
}

private struct MusicSnapshot: Codable, Sendable {
    var authorization = "notDetermined"
    var canPlayCatalogContent: Bool?
    var lookupLoading = false
    var lookupSong: CatalogSong?
    var playback = "stopped"
    var currentSongId: String?
    var positionMs: Int64 = 0
    var durationMs: Int64 = 0
    var error: String?
    var catalogSearchRequestId: Int64 = 0
    var catalogSearchLoading = false
    var catalogSearchHasMore = false
    var catalogSearchError: String?
    var catalogSearchResults: [CatalogSong] = []
    var collectionUnavailableCount = 0
    var collectionSkippedCount = 0
    var collectionRequestId: Int64 = 0
    var collectionLoading = false
    var collectionHasMore = false
    var collectionError: String?
    var collectionTitle: String?
    var collectionResults: [CatalogSong] = []
}

private final class SnapshotStore: @unchecked Sendable {
    private let lock = NSLock()
    private var snapshot = MusicSnapshot()

    func read() -> String {
        lock.lock()
        defer { lock.unlock() }
        let data = (try? JSONEncoder().encode(snapshot)) ?? Data("{}".utf8)
        return String(decoding: data, as: UTF8.self)
    }

    func update(_ update: (inout MusicSnapshot) -> Void) {
        lock.lock()
        defer { lock.unlock() }
        update(&snapshot)
    }
}

private let snapshotStore = SnapshotStore()

@available(macOS 14.0, *)
func prepareMusicDeveloperToken(using provider: any MusicDeveloperTokenProvider = MusicDataRequest.tokenProvider) async throws {
    do {
        _ = try await provider.developerToken(options: [])
    } catch MusicTokenRequestError.developerTokenRequestFailed {
        // MusicKit caches failed lookups too. Allow a corrected App Service
        // registration to recover without repeatedly returning the cached error.
        _ = try await provider.developerToken(options: .ignoreCache)
    }
}

@available(macOS 14.0, *)
@MainActor
private final class MusicKitService {
    static let shared = MusicKitService()

    private let player = ApplicationMusicPlayer.shared
    private var selectedSong: Song?
    private var pollTimer: Timer?
    private var playbackGeneration: UInt64 = 0
    private var preparingPlayback = false
    private var lastObservedPlayback = "stopped"
    private var catalogSearchGeneration: Int64 = 0
    private var collectionGeneration: Int64 = 0
    private var collectionTracks: MusicItemCollection<MusicKit.Track>?
    private var collectionStorefront = "us"

    private init() {
        refreshSnapshot()
        pollTimer = Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.refreshSnapshot() }
        }
    }

    func requestAuthorization() {
        Task {
            let status = await MusicAuthorization.request()
            snapshotStore.update { $0.authorization = status.rawValue }
            await refreshSubscription()
        }
    }

    func resolveSong(id: String) {
        snapshotStore.update {
            $0.lookupLoading = true
            $0.lookupSong = nil
            $0.error = nil
        }

        Task {
            do {
                try await ensureAuthorized()
                let song = try await fetchSong(id: id)
                snapshotStore.update {
                    $0.lookupSong = catalogSong(from: song, storefront: "us")
                    $0.lookupLoading = false
                    $0.error = nil
                }
            } catch {
                snapshotStore.update {
                    $0.lookupLoading = false
                    $0.error = error.localizedDescription
                }
            }
        }
    }

    func searchCatalog(term: String, offset: Int, requestId: Int64) {
        catalogSearchGeneration = requestId
        snapshotStore.update {
            $0.catalogSearchRequestId = requestId
            $0.catalogSearchLoading = true
            $0.catalogSearchError = nil
            if offset == 0 { $0.catalogSearchResults = [] }
        }
        Task {
            do {
                try await ensureAuthorized()
                var request = MusicCatalogSearchRequest(term: term, types: [Song.self])
                request.limit = 25
                request.offset = max(0, offset)
                let response = try await request.response()
                guard catalogSearchGeneration == requestId else { return }
                let songs = response.songs
                let mapped = songs.map { catalogSong(from: $0, storefront: "us") }
                snapshotStore.update {
                    $0.catalogSearchLoading = false
                    $0.catalogSearchHasMore = response.songs.hasNextBatch
                    if offset == 0 { $0.catalogSearchResults = mapped }
                    else { $0.catalogSearchResults.append(contentsOf: mapped) }
                    $0.catalogSearchError = nil
                }
            } catch {
                guard catalogSearchGeneration == requestId else { return }
                snapshotStore.update {
                    $0.catalogSearchLoading = false
                    $0.catalogSearchError = error.localizedDescription
                }
            }
        }
    }

    func resolveCollection(kind: String, id: String, storefront: String, isLibrary: Bool, requestId: Int64) {
        collectionGeneration = requestId
        collectionTracks = nil
        collectionStorefront = storefront
        snapshotStore.update {
            $0.collectionRequestId = requestId
            $0.collectionLoading = true
            $0.collectionHasMore = false
            $0.collectionError = nil
            $0.collectionTitle = nil
            $0.collectionResults = []
            $0.collectionUnavailableCount = 0
            $0.collectionSkippedCount = 0
        }
        Task {
            do {
                try await ensureAuthorized()
                let title: String
                let tracks: MusicItemCollection<MusicKit.Track>
                if isLibrary {
                    guard kind == "playlist" else { throw MusicKitBridgeError.collectionUnavailable }
                    var request = MusicLibraryRequest<Playlist>()
                    request.filter(matching: \.id, equalTo: MusicItemID(id))
                    request.limit = 1
                    guard let playlist = try await request.response().items.first else {
                        throw MusicKitBridgeError.collectionUnavailable
                    }
                    let expanded = try await playlist.with([.tracks])
                    guard let playlistTracks = expanded.tracks else { throw MusicKitBridgeError.collectionUnavailable }
                    title = playlist.name
                    tracks = playlistTracks
                } else if kind == "album" {
                    let request = MusicCatalogResourceRequest<Album>(matching: \.id, equalTo: MusicItemID(id))
                    guard let album = try await request.response().items.first else { throw MusicKitBridgeError.collectionUnavailable }
                    let expanded = try await album.with([.tracks])
                    guard let albumTracks = expanded.tracks else { throw MusicKitBridgeError.collectionUnavailable }
                    title = album.title
                    tracks = albumTracks
                } else if kind == "playlist" {
                    let request = MusicCatalogResourceRequest<Playlist>(matching: \.id, equalTo: MusicItemID(id))
                    guard let playlist = try await request.response().items.first else { throw MusicKitBridgeError.collectionUnavailable }
                    let expanded = try await playlist.with([.tracks])
                    guard let playlistTracks = expanded.tracks else { throw MusicKitBridgeError.collectionUnavailable }
                    title = playlist.name
                    tracks = playlistTracks
                } else {
                    throw MusicKitBridgeError.collectionUnavailable
                }
                guard collectionGeneration == requestId else { return }
                collectionTracks = tracks
                let songs = catalogSongs(from: tracks, storefront: storefront)
                snapshotStore.update {
                    $0.collectionLoading = false
                    $0.collectionHasMore = tracks.hasNextBatch
                    $0.collectionTitle = title
                    $0.collectionResults = songs
                    $0.collectionUnavailableCount = songs.filter { $0.durationMs <= 0 || $0.canonicalUrl == nil }.count
                    $0.collectionSkippedCount = max(0, tracks.count - songs.count)
                    $0.collectionError = nil
                }
            } catch {
                guard collectionGeneration == requestId else { return }
                snapshotStore.update {
                    $0.collectionLoading = false
                    $0.collectionError = error.localizedDescription
                }
            }
        }
    }

    func loadNextCollectionBatch(requestId: Int64) {
        guard collectionTracks?.hasNextBatch == true else { return }
        collectionGeneration = requestId
        snapshotStore.update {
            $0.collectionRequestId = requestId
            $0.collectionLoading = true
            $0.collectionError = nil
        }
        Task {
            do {
                guard let current = collectionTracks,
                      let next = try await current.nextBatch(limit: 50),
                      collectionGeneration == requestId else { return }
                var combined = current
                combined += next
                collectionTracks = combined
                let songs = catalogSongs(from: next, storefront: collectionStorefront)
                snapshotStore.update {
                    $0.collectionLoading = false
                    $0.collectionHasMore = combined.hasNextBatch
                    $0.collectionResults.append(contentsOf: songs)
                    $0.collectionUnavailableCount += songs.filter { $0.durationMs <= 0 || $0.canonicalUrl == nil }.count
                    $0.collectionSkippedCount += max(0, next.count - songs.count)
                    $0.collectionError = nil
                }
            } catch {
                guard collectionGeneration == requestId else { return }
                snapshotStore.update {
                    $0.collectionLoading = false
                    $0.collectionError = error.localizedDescription
                }
            }
        }
    }

    func playSong(id: String) {
        playbackGeneration &+= 1
        let generation = playbackGeneration
        preparingPlayback = true
        lastObservedPlayback = "stopped"
        snapshotStore.update {
            $0.playback = "loading"
            $0.currentSongId = id
            $0.positionMs = 0
            $0.durationMs = 0
            $0.error = nil
        }
        Task {
            do {
                try await ensureAuthorized()
                let subscription = try await MusicSubscription.current
                snapshotStore.update { $0.canPlayCatalogContent = subscription.canPlayCatalogContent }
                guard subscription.canPlayCatalogContent else {
                    throw MusicKitBridgeError.subscriptionRequired
                }
                let song = try await fetchSong(id: id)
                guard generation == playbackGeneration else { return }
                selectedSong = song
                try await startPlayback(song: song, generation: generation)
                guard generation == playbackGeneration else { return }
                preparingPlayback = false
                snapshotStore.update { $0.error = nil }
                refreshSnapshot()
            } catch {
                guard generation == playbackGeneration else { return }
                preparingPlayback = false
                snapshotStore.update { $0.error = error.localizedDescription }
                refreshSnapshot()
            }
        }
    }

    func prepareSong(id: String) {
        playbackGeneration &+= 1
        let generation = playbackGeneration
        preparingPlayback = true
        lastObservedPlayback = "stopped"
        snapshotStore.update {
            $0.playback = "loading"
            $0.currentSongId = id
            $0.positionMs = 0
            $0.durationMs = 0
            $0.error = nil
        }
        Task {
            do {
                try await ensureAuthorized()
                let subscription = try await MusicSubscription.current
                snapshotStore.update { $0.canPlayCatalogContent = subscription.canPlayCatalogContent }
                guard subscription.canPlayCatalogContent else { throw MusicKitBridgeError.subscriptionRequired }
                let song = try await fetchSong(id: id)
                guard generation == playbackGeneration else { return }
                selectedSong = song
                player.queue = ApplicationMusicPlayer.Queue(for: [song])
                try await player.prepareToPlay()
                guard generation == playbackGeneration else { return }
                player.pause()
                preparingPlayback = false
                snapshotStore.update { $0.playback = "paused"; $0.error = nil }
                refreshSnapshot()
            } catch {
                guard generation == playbackGeneration else { return }
                preparingPlayback = false
                snapshotStore.update { $0.playback = "stopped"; $0.error = error.localizedDescription }
            }
        }
    }

    func pause() {
        playbackGeneration &+= 1
        preparingPlayback = false
        player.pause()
        refreshSnapshot()
    }

    func resume() {
        guard !preparingPlayback else { return }
        let generation = playbackGeneration
        Task {
            do {
                try await ensureAuthorized()
                guard generation == playbackGeneration else { return }
                try await player.play()
                guard generation == playbackGeneration else { return }
                snapshotStore.update { $0.error = nil }
                refreshSnapshot()
            } catch {
                guard generation == playbackGeneration else { return }
                snapshotStore.update { $0.error = error.localizedDescription }
                refreshSnapshot()
            }
        }
    }

    func seek(positionMs: Int64) {
        player.playbackTime = max(0, Double(positionMs) / 1000)
        refreshSnapshot()
    }

    func stop() {
        playbackGeneration &+= 1
        preparingPlayback = false
        player.stop()
        selectedSong = nil
        lastObservedPlayback = "stopped"
        snapshotStore.update {
            $0.currentSongId = nil
            $0.positionMs = 0
            $0.durationMs = 0
            $0.error = nil
        }
        refreshSnapshot()
    }

    private func startPlayback(song: Song, generation: UInt64) async throws {
        // MusicKit can fail while warming up. Rebuild and retry the queue once,
        // keeping authorization, subscription and catalog failures outside this retry.
        for attempt in 0..<2 {
            guard generation == playbackGeneration else { return }
            do {
                player.stop()
                player.queue = ApplicationMusicPlayer.Queue(for: [song])
                try await player.prepareToPlay()
                guard generation == playbackGeneration else { return }
                try await player.play()
                return
            } catch {
                guard generation == playbackGeneration else { return }
                if attempt == 1 { throw error }
                try await Task.sleep(nanoseconds: 400_000_000)
            }
        }
    }

    private func ensureAuthorized() async throws {
        if MusicAuthorization.currentStatus != .authorized {
            let status = await MusicAuthorization.request()
            snapshotStore.update { $0.authorization = status.rawValue }
            guard status == .authorized else {
                throw MusicKitBridgeError.authorizationDenied
            }
        }
        try await prepareMusicDeveloperToken()
    }

    private func refreshSubscription() async {
        do {
            let subscription = try await MusicSubscription.current
            snapshotStore.update { $0.canPlayCatalogContent = subscription.canPlayCatalogContent }
        } catch {
            snapshotStore.update { $0.canPlayCatalogContent = false }
        }
        refreshSnapshot()
    }

    private func fetchSong(id: String) async throws -> Song {
        let request = MusicCatalogResourceRequest<Song>(matching: \.id, equalTo: MusicItemID(id))
        guard let song = try await request.response().items.first else {
            throw MusicKitBridgeError.songUnavailable
        }
        return song
    }

    private func catalogSong(from song: Song, storefront: String) -> CatalogSong {
        let sourceUrl = song.url
        let resolvedStorefront = sourceUrl?.pathComponents.dropFirst().first(where: { $0.count == 2 })?.lowercased() ?? storefront
        let slug = song.title
            .components(separatedBy: CharacterSet.alphanumerics.inverted)
            .filter { !$0.isEmpty }
            .joined(separator: "-")
            .lowercased()
        let canonicalUrl = sourceUrl?.absoluteString ?? "https://music.apple.com/\(resolvedStorefront)/song/\(slug.isEmpty ? "song" : slug)/\(song.id.rawValue)"
        return CatalogSong(
            id: song.id.rawValue,
            title: song.title,
            artistName: song.artistName,
            durationMs: Int64((song.duration ?? 0) * 1000),
            artworkUrl: song.artwork?.url(width: 512, height: 512)?.absoluteString,
            storefront: resolvedStorefront,
            canonicalUrl: canonicalUrl
        )
    }

    private func catalogSongs(from tracks: MusicItemCollection<MusicKit.Track>, storefront: String) -> [CatalogSong] {
        tracks.compactMap { track in
            guard case let .song(song) = track else { return nil }
            return catalogSong(from: song, storefront: storefront)
        }
    }

    private func refreshSnapshot() {
        // Keep startup/retry visible as loading, rather than reporting a stale
        // paused/ended state from the previous queue while MusicKit buffers.
        if preparingPlayback { return }
        var playback: String
        switch player.state.playbackStatus {
        case .playing:
            playback = "playing"
        case .paused:
            playback = "paused"
        case .interrupted:
            playback = "paused"
        case .seekingForward, .seekingBackward:
            playback = "playing"
        case .stopped:
            playback = "stopped"
        @unknown default:
            playback = "stopped"
        }

        let positionMs = Int64(max(0, player.playbackTime * 1000))
        let durationMs = Int64(max(0, (selectedSong?.duration ?? 0) * 1000))
        if playback == "stopped", lastObservedPlayback == "playing", selectedSong != nil {
            playback = "ended"
        } else if playback == "stopped", lastObservedPlayback == "ended" {
            playback = "ended"
        }
        if playback == "ended" {
            lastObservedPlayback = "ended"
        } else if playback != "stopped" {
            lastObservedPlayback = playback
        }
        snapshotStore.update {
            $0.authorization = MusicAuthorization.currentStatus.rawValue
            $0.playback = playback
            $0.currentSongId = selectedSong?.id.rawValue
            $0.positionMs = playback == "ended" ? durationMs : positionMs
            $0.durationMs = durationMs
        }
    }
}

private enum MusicKitBridgeError: LocalizedError {
    case authorizationDenied
    case subscriptionRequired
    case songUnavailable
    case collectionUnavailable

    var errorDescription: String? {
        switch self {
        case .authorizationDenied:
            return "Allow OPAL to access Apple Music, then try again."
        case .subscriptionRequired:
            return "An Apple Music subscription is required to play this song."
        case .songUnavailable:
            return "This song is unavailable in the current Apple Music storefront."
        case .collectionUnavailable:
            return "This Apple Music collection is unavailable in the current storefront or library."
        }
    }
}

@_cdecl("opal_music_request_authorization")
public func opalMusicRequestAuthorization() {
    guard #available(macOS 14.0, *) else { return }
    Task { @MainActor in MusicKitService.shared.requestAuthorization() }
}

@_cdecl("opal_music_available")
public func opalMusicAvailable() -> Int32 {
    if #available(macOS 14.0, *) { return 1 }
    return 0
}

@_cdecl("opal_music_resolve_song")
public func opalMusicResolveSong(_ catalogId: UnsafePointer<CChar>?) {
    guard #available(macOS 14.0, *), let catalogId else { return }
    let id = String(cString: catalogId)
    Task { @MainActor in MusicKitService.shared.resolveSong(id: id) }
}

@_cdecl("opal_music_search_catalog")
public func opalMusicSearchCatalog(_ term: UnsafePointer<CChar>?, _ offset: Int32, _ requestId: Int64) {
    guard #available(macOS 14.0, *), let term else { return }
    let value = String(cString: term)
    Task { @MainActor in MusicKitService.shared.searchCatalog(term: value, offset: Int(offset), requestId: requestId) }
}

@_cdecl("opal_music_resolve_collection")
public func opalMusicResolveCollection(_ kind: UnsafePointer<CChar>?, _ catalogId: UnsafePointer<CChar>?, _ storefront: UnsafePointer<CChar>?, _ isLibrary: Int32, _ requestId: Int64) {
    guard #available(macOS 14.0, *), let kind, let catalogId, let storefront else { return }
    let resourceKind = String(cString: kind)
    let id = String(cString: catalogId)
    let region = String(cString: storefront)
    Task { @MainActor in MusicKitService.shared.resolveCollection(kind: resourceKind, id: id, storefront: region, isLibrary: isLibrary != 0, requestId: requestId) }
}

@_cdecl("opal_music_load_collection_next")
public func opalMusicLoadCollectionNext(_ requestId: Int64) {
    guard #available(macOS 14.0, *) else { return }
    Task { @MainActor in MusicKitService.shared.loadNextCollectionBatch(requestId: requestId) }
}

@_cdecl("opal_music_play_song")
public func opalMusicPlaySong(_ catalogId: UnsafePointer<CChar>?) {
    guard #available(macOS 14.0, *), let catalogId else { return }
    let id = String(cString: catalogId)
    Task { @MainActor in MusicKitService.shared.playSong(id: id) }
}

@_cdecl("opal_music_prepare_song")
public func opalMusicPrepareSong(_ catalogId: UnsafePointer<CChar>?) {
    guard #available(macOS 14.0, *), let catalogId else { return }
    let id = String(cString: catalogId)
    Task { @MainActor in MusicKitService.shared.prepareSong(id: id) }
}

@_cdecl("opal_music_pause")
public func opalMusicPause() {
    guard #available(macOS 14.0, *) else { return }
    Task { @MainActor in MusicKitService.shared.pause() }
}

@_cdecl("opal_music_resume")
public func opalMusicResume() {
    guard #available(macOS 14.0, *) else { return }
    Task { @MainActor in MusicKitService.shared.resume() }
}

@_cdecl("opal_music_seek")
public func opalMusicSeek(_ positionMs: Int64) {
    guard #available(macOS 14.0, *) else { return }
    Task { @MainActor in MusicKitService.shared.seek(positionMs: positionMs) }
}

@_cdecl("opal_music_stop")
public func opalMusicStop() {
    guard #available(macOS 14.0, *) else { return }
    Task { @MainActor in MusicKitService.shared.stop() }
}

@_cdecl("opal_music_status_json")
public func opalMusicStatusJSON() -> UnsafeMutablePointer<CChar>? {
    strdup(snapshotStore.read())
}

@_cdecl("opal_music_free_string")
public func opalMusicFreeString(_ value: UnsafeMutablePointer<CChar>?) {
    free(value)
}
