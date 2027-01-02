package page.yomy

import page.yomy.auth.AuthAuditLogsTable
import page.yomy.auth.AuthService
import page.yomy.auth.BCryptPasswordHasher
import page.yomy.auth.ExposedApiKeyRepository
import page.yomy.auth.ExposedAuditLogRepository
import page.yomy.auth.ExposedSessionRepository
import page.yomy.auth.ExposedUserRepository
import page.yomy.auth.JwtService
import page.yomy.auth.SubsonicCrypto
import page.yomy.auth.UserApiKeysTable
import page.yomy.auth.UserSessionsTable
import page.yomy.auth.UserAvatarsTable
import page.yomy.auth.UsersTable
import page.yomy.collection.AllCollectionTables
import page.yomy.collection.CollectionService
import page.yomy.collection.ExposedCollectionRepository
import page.yomy.common.ClientIpResolver
import page.yomy.config.AppConfig
import page.yomy.db.DatabaseFactory
import page.yomy.downloads.AllDownloadTables
import page.yomy.downloads.DownloadsService
import page.yomy.downloads.ExposedDownloadsRepository
import page.yomy.downloads.installDownloadSourceTriggers
import page.yomy.library.AllLibraryTables
import page.yomy.library.ArtworkStore
import page.yomy.library.ArtworkThumbnailCache
import page.yomy.library.ExposedLibraryCatalogRepository
import page.yomy.library.ExposedLibraryRepository
import page.yomy.library.ExposedLibrarySettingsRepository
import page.yomy.library.ExposedScanJobRepository
import page.yomy.library.LibraryService
import page.yomy.library.metadata.MetadataService
import page.yomy.library.SqlLikeSearchIndex
import page.yomy.library.SqliteFts5SearchIndex
import page.yomy.library.scanner.AudioFileLockManager
import page.yomy.library.scanner.LibraryScannerEngine
import page.yomy.library.scanner.ScanEventBus
import page.yomy.plugins.configureHttp
import page.yomy.plugins.configureMonitoring
import page.yomy.plugins.configureOpenApi
import page.yomy.plugins.configureRateLimiting
import page.yomy.plugins.configureRouting
import page.yomy.plugins.configureSecurity
import page.yomy.plugins.configureSerialization
import page.yomy.plugins.configureStatusPages
import page.yomy.plugins.configureWebStatic
import page.yomy.subsonic.SubsonicService
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationStopped
import kotlinx.coroutines.runBlocking

fun main(args: Array<String>) {
    io.ktor.server.netty.EngineMain.main(args)
}

fun Application.module() {
    val appConfig = AppConfig.from(environment.config)
    val databaseManager = DatabaseFactory.init(
        appConfig,
        UsersTable,
        UserAvatarsTable,
        UserSessionsTable,
        UserApiKeysTable,
        AuthAuditLogsTable,
        *AllLibraryTables,
        *AllCollectionTables,
        *AllDownloadTables,
    )

    val libraryRepository = ExposedLibraryRepository(databaseManager)
    val librarySettingsRepository = ExposedLibrarySettingsRepository(databaseManager, appConfig.library)
    val libraryCatalogRepository = ExposedLibraryCatalogRepository(databaseManager)
    val scanJobRepository = ExposedScanJobRepository(databaseManager)
    val artworkStore = ArtworkStore(databaseManager, appConfig.paths.dataDir, appConfig.paths.cacheDir)
    val artworkThumbnails = ArtworkThumbnailCache(appConfig.paths.cacheDir)
    val searchIndex = if (databaseManager.isSqlite) {
        SqliteFts5SearchIndex(databaseManager)
    } else {
        SqlLikeSearchIndex(databaseManager)
    }
    val fileLockManager = AudioFileLockManager()
    val scanEventBus = ScanEventBus()
    val scannerEngine = LibraryScannerEngine(
        libraryConfig = appConfig.library,
        libraryRepository = libraryRepository,
        settingsRepository = librarySettingsRepository,
        catalogRepository = libraryCatalogRepository,
        scanJobRepository = scanJobRepository,
        artworkStore = artworkStore,
        fileLockManager = fileLockManager,
        eventBus = scanEventBus,
    )
    val libraryService = LibraryService(
        metadata = MetadataService(databaseManager, libraryCatalogRepository),
        pluginsDir = java.nio.file.Path.of(appConfig.paths.pluginsDir),
        libraryRepository = libraryRepository,
        settingsRepository = librarySettingsRepository,
        catalogRepository = libraryCatalogRepository,
        scanJobRepository = scanJobRepository,
        artworkStore = artworkStore,
        artworkThumbnails = artworkThumbnails,
        searchIndex = searchIndex,
        scannerEngine = scannerEngine,
        scanEventBus = scanEventBus,
        fileLockManager = fileLockManager,
    )
    try {
        runBlocking {
            if (databaseManager.isSqlite) databaseManager.dbWrite { installDownloadSourceTriggers() }
            scanJobRepository.recoverInterruptedJobs()
            searchIndex.initSchema()
            runCatching { artworkStore.migrateLegacyCache() }
                .onFailure { environment.log.warn("Failed to migrate legacy artwork cache", it) }
            libraryRepository.ensureDefaultLocalLibrary(appConfig.paths.musicDir)
            libraryCatalogRepository.refreshDefaultArtistArtwork()
        }
    } catch (t: Throwable) {
        runCatching { scannerEngine.close() }
        runCatching { databaseManager.close() }
        throw t
    }
    monitor.subscribe(ApplicationStopped) {
        runCatching { scannerEngine.close() }
            .onFailure { environment.log.warn("Failed to close scanner engine", it) }
        runCatching { databaseManager.close() }
            .onFailure { environment.log.warn("Failed to close database manager", it) }
    }

    val userRepository = ExposedUserRepository(databaseManager)
    val sessionRepository = ExposedSessionRepository(databaseManager)
    val apiKeyRepository = ExposedApiKeyRepository(databaseManager)
    val auditLogRepository = ExposedAuditLogRepository(databaseManager)
    val collectionRepository = ExposedCollectionRepository(databaseManager)
    val downloadsService = DownloadsService(ExposedDownloadsRepository(databaseManager))
    val collectionService = CollectionService(
        collectionRepository = collectionRepository,
        catalogRepository = libraryCatalogRepository,
    )
    val subsonicService = SubsonicService(
        collectionService = collectionService,
        libraryRepository = libraryRepository,
        catalogRepository = libraryCatalogRepository,
        searchIndex = searchIndex,
        libraryService = libraryService,
        userRepository = userRepository,
        collectionRepository = collectionRepository,
    )
    val passwordHasher = BCryptPasswordHasher(appConfig.auth.bcryptCost)
    val jwtService = JwtService(appConfig.auth, appConfig.paths)
    val subsonicCrypto = SubsonicCrypto(appConfig.auth, appConfig.paths)
    val authService = AuthService(
        authConfig = appConfig.auth,
        userRepository = userRepository,
        sessionRepository = sessionRepository,
        apiKeyRepository = apiKeyRepository,
        auditLogRepository = auditLogRepository,
        passwordHasher = passwordHasher,
        jwtService = jwtService,
        subsonicCrypto = subsonicCrypto,
    )

    val clientIpResolver = ClientIpResolver(appConfig.http.trustedProxies)

    configureSerialization()
    configureMonitoring()
    configureStatusPages()
    configureHttp(appConfig)
    configureRateLimiting(appConfig, clientIpResolver)
    configureSecurity(
        config = appConfig,
        jwtService = jwtService,
        userRepository = userRepository,
        sessionRepository = sessionRepository,
        apiKeyRepository = apiKeyRepository,
        subsonicCrypto = subsonicCrypto,
    )
    configureRouting(
        config = appConfig,
        authService = authService,
        libraryService = libraryService,
        collectionService = collectionService,
        downloadsService = downloadsService,
        subsonicService = subsonicService,
        userRepository = userRepository,
        sessionRepository = sessionRepository,
        clientIpResolver = clientIpResolver,
    )
    configureOpenApi(appConfig)
    appConfig.paths.webDir?.let(::configureWebStatic)
}
