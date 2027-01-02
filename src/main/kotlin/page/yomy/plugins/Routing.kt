package page.yomy.plugins

import page.yomy.auth.AuthService
import page.yomy.auth.SessionRepository
import page.yomy.auth.UserRepository
import page.yomy.auth.configureAuthRoutes
import page.yomy.collection.CollectionService
import page.yomy.collection.configureCollectionRoutes
import page.yomy.common.ClientIpResolver
import page.yomy.common.HealthResponse
import page.yomy.common.NativeApiInfo
import page.yomy.common.ServerInfoResponse
import page.yomy.config.AppConfig
import page.yomy.downloads.DownloadsService
import page.yomy.downloads.configureDownloadsRoutes
import page.yomy.library.LibraryService
import page.yomy.library.configureLibraryRoutes
import page.yomy.media.FfmpegTranscoder
import page.yomy.subsonic.SubsonicService
import page.yomy.subsonic.configureSubsonicRoutes
import io.ktor.http.HttpStatusCode
import io.ktor.server.application.Application
import io.ktor.server.response.respond
import io.ktor.server.response.respondText
import io.ktor.server.routing.get
import io.ktor.server.routing.routing

private val NATIVE_API_MAJOR_VERSIONS = listOf(1)

fun Application.configureRouting(
    config: AppConfig,
    authService: AuthService,
    libraryService: LibraryService,
    collectionService: CollectionService,
    downloadsService: DownloadsService,
    subsonicService: SubsonicService,
    userRepository: UserRepository,
    sessionRepository: SessionRepository,
    clientIpResolver: ClientIpResolver = ClientIpResolver(config.http.trustedProxies),
) {
    routing {
        if (config.paths.webDir == null) {
            /**
             * Root endpoint returning a plain service identifier.
             */
            get("/") {
                call.respondText("Miusk Server", status = HttpStatusCode.OK)
            }
        }

        /**
         * Health check endpoint for Docker and load balancer probes.
         */
        get("/health") {
            call.respond(
                status = HttpStatusCode.OK,
                message = HealthResponse(
                    status = "UP",
                    service = "miusk",
                    version = config.openApi.version,
                ),
            )
        }

        /**
         * Stable public server identity and native API compatibility declaration for client probing.
         */
        get("/api/info") {
            call.respond(
                status = HttpStatusCode.OK,
                message = ServerInfoResponse(
                    service = "miusk",
                    nativeApi = NativeApiInfo(
                        supportedMajorVersions = NATIVE_API_MAJOR_VERSIONS,
                    ),
                ),
            )
        }

        configureAuthRoutes(authService, clientIpResolver)
        val transcoder = FfmpegTranscoder(config.transcode)
        configureLibraryRoutes(libraryService, transcoder, userRepository, sessionRepository)
        configureCollectionRoutes(collectionService)
        configureDownloadsRoutes(downloadsService)
        configureSubsonicRoutes(subsonicService, transcoder)
    }
}
