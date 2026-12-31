package com.youmy.plugins

import com.youmy.auth.AuthService
import com.youmy.auth.SessionRepository
import com.youmy.auth.UserRepository
import com.youmy.auth.configureAuthRoutes
import com.youmy.collection.CollectionService
import com.youmy.collection.configureCollectionRoutes
import com.youmy.common.ClientIpResolver
import com.youmy.common.HealthResponse
import com.youmy.common.NativeApiInfo
import com.youmy.common.ServerInfoResponse
import com.youmy.config.AppConfig
import com.youmy.library.LibraryService
import com.youmy.library.configureLibraryRoutes
import com.youmy.media.FfmpegTranscoder
import com.youmy.subsonic.SubsonicService
import com.youmy.subsonic.configureSubsonicRoutes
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
        configureSubsonicRoutes(subsonicService, transcoder)
    }
}
