import Foundation
import MusicKit

private actor TokenProviderStub: MusicDeveloperTokenProvider {
    private var responses: [Result<String, MusicTokenRequestError>]
    private(set) var requests: [MusicTokenRequestOptions] = []

    init(_ responses: [Result<String, MusicTokenRequestError>]) {
        self.responses = responses
    }

    func developerToken(options: MusicTokenRequestOptions) async throws -> String {
        requests.append(options)
        precondition(!responses.isEmpty, "Token recovery made an unexpected extra request")
        return try responses.removeFirst().get()
    }
}

@main
struct AppleMusicTokenTests {
    static func main() async throws {
        let cached = TokenProviderStub([.success("cached")])
        try await prepareMusicDeveloperToken(using: cached)
        let cachedRequests = await cached.requests
        precondition(cachedRequests == [[]], "A valid cached token must not force a refresh")

        let recovered = TokenProviderStub([.failure(.developerTokenRequestFailed), .success("fresh")])
        try await prepareMusicDeveloperToken(using: recovered)
        let recoveredRequests = await recovered.requests
        precondition(recoveredRequests == [[], .ignoreCache], "A cached developer-token failure must retry without the cache")

        let unavailable = TokenProviderStub([.failure(.developerTokenRequestFailed), .failure(.developerTokenRequestFailed)])
        do {
            try await prepareMusicDeveloperToken(using: unavailable)
            preconditionFailure("A persistent developer-token failure must remain an error")
        } catch MusicTokenRequestError.developerTokenRequestFailed {}
        let failedRequests = await unavailable.requests
        precondition(failedRequests == [[], .ignoreCache], "Recovery must stop after one refresh")

        for error in [MusicTokenRequestError.permissionDenied, .userNotSignedIn, .userTokenRevoked] {
            let denied = TokenProviderStub([.failure(error)])
            do {
                try await prepareMusicDeveloperToken(using: denied)
                preconditionFailure("An unrelated authorization error must propagate")
            } catch let actual as MusicTokenRequestError {
                precondition(actual == error)
            }
            let deniedRequests = await denied.requests
            precondition(deniedRequests == [[]], "Unrelated authorization errors must not trigger token refresh")
        }
        print("Apple Music token recovery: cached success, cache bypass, bounded failure, and authorization errors passed")
    }
}
