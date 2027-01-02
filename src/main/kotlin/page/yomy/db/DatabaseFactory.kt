package page.yomy.db

import page.yomy.config.AppConfig
import com.zaxxer.hikari.HikariConfig
import com.zaxxer.hikari.HikariDataSource
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.jetbrains.exposed.v1.core.Table
import org.jetbrains.exposed.v1.jdbc.Database
import org.jetbrains.exposed.v1.jdbc.JdbcTransaction
import org.jetbrains.exposed.v1.jdbc.SchemaUtils
import org.jetbrains.exposed.v1.jdbc.transactions.transaction
import org.slf4j.LoggerFactory
import org.sqlite.SQLiteConfig
import org.sqlite.SQLiteDataSource
import java.nio.file.Files
import java.nio.file.Path

class DatabaseManager(
    val database: Database,
    private val dataSource: HikariDataSource,
    val isSqlite: Boolean,
) : AutoCloseable {
    private val writeMutex = Mutex()

    suspend fun <T> dbRead(block: JdbcTransaction.() -> T): T = withContext(Dispatchers.IO) {
        transaction(db = database, statement = block)
    }

    suspend fun <T> dbWrite(block: JdbcTransaction.() -> T): T = writeMutex.withLock {
        withContext(Dispatchers.IO) {
            transaction(db = database, statement = block)
        }
    }

    override fun close() {
        if (!dataSource.isClosed) {
            dataSource.close()
        }
    }
}

object DatabaseFactory {
    private val logger = LoggerFactory.getLogger(DatabaseFactory::class.java)

    fun init(config: AppConfig, vararg tables: Table): DatabaseManager {
        val resolvedUrl = resolveJdbcUrl(config)
        val isSqlite = resolvedUrl.startsWith("jdbc:sqlite:", ignoreCase = true)

        val hikariConfig = HikariConfig().apply {
            maximumPoolSize = config.database.maxPoolSize.coerceAtLeast(1)
            isAutoCommit = false
            poolName = if (isSqlite) "miusk-sqlite-pool" else "miusk-db-pool"
            if (isSqlite) {
                val sqliteConfig = SQLiteConfig().apply {
                    enforceForeignKeys(true)
                    setBusyTimeout(5000)
                    setJournalMode(SQLiteConfig.JournalMode.WAL)
                    setSynchronous(SQLiteConfig.SynchronousMode.NORMAL)
                }
                val sqliteDataSource = SQLiteDataSource(sqliteConfig).apply {
                    url = resolvedUrl
                }
                dataSource = sqliteDataSource
                transactionIsolation = "TRANSACTION_SERIALIZABLE"
            } else {
                jdbcUrl = resolvedUrl
            }
        }

        val dataSource = HikariDataSource(hikariConfig)
        val database = try {
            val db = Database.connect(dataSource)
            if (tables.isNotEmpty()) {
                transaction(db = db) {
                    SchemaUtils.createMissingTablesAndColumns(*tables)
                    if (isSqlite && tables.any { it.tableName == "play_history" }) {
                        // Never expose global row IDs or renumber cursors already synced by a client.
                        exec(
                            """
                            UPDATE play_history SET sequence = pending.cursor
                            FROM (
                                SELECT legacy.rowid AS rid,
                                    ROW_NUMBER() OVER (PARTITION BY legacy.user_id ORDER BY legacy.rowid)
                                    + COALESCE((SELECT MAX(sequence) FROM play_history
                                                WHERE user_id = legacy.user_id), 0) AS cursor
                                FROM play_history AS legacy WHERE legacy.sequence IS NULL
                            ) AS pending
                            WHERE play_history.rowid = pending.rid
                            """.trimIndent()
                        )
                    }
                    if (isSqlite && tables.any { it.tableName == "tracks" }) {
                        exec("CREATE INDEX IF NOT EXISTS idx_tracks_default_list ON tracks(missing_since, sort_title, id)")
                        exec("CREATE INDEX IF NOT EXISTS idx_tracks_lyrics_title ON tracks(lower(title), id) WHERE missing_since IS NULL AND has_lyrics = 1")
                    }
                    if (isSqlite && tables.any { it.tableName == "artists" }) {
                        exec("CREATE INDEX IF NOT EXISTS idx_artists_display_name ON artists(lower(name))")
                    }
                }
            }
            db
        } catch (t: Throwable) {
            runCatching { dataSource.close() }
            throw t
        }

        if (isSqlite) {
            logger.info("Initialized SQLite database (WAL mode, maxPoolSize={})", hikariConfig.maximumPoolSize)
        } else {
            logger.info("Initialized JDBC database (maxPoolSize={})", hikariConfig.maximumPoolSize)
        }

        return DatabaseManager(database = database, dataSource = dataSource, isSqlite = isSqlite)
    }

    private fun resolveJdbcUrl(config: AppConfig): String {
        val configuredUrl = config.database.url
        if (configuredUrl.isBlank()) {
            val dbPath = Path.of(config.paths.dataDir).resolve("miusk.db").toAbsolutePath().normalize()
            dbPath.parent?.let { Files.createDirectories(it) }
            return "jdbc:sqlite:$dbPath"
        }

        if (configuredUrl.startsWith("jdbc:sqlite:", ignoreCase = true)) {
            val target = configuredUrl.substringAfter(":", "").substringAfter(":", "")
            val isMemory = target.equals(":memory:", ignoreCase = true)
            val isUri = target.startsWith("file:", ignoreCase = true)
            if (target.isNotBlank() && !isMemory && !isUri) {
                val pathPart = target.substringBefore('?')
                if (pathPart.isNotBlank()) {
                    val dbPath = Path.of(pathPart).toAbsolutePath().normalize()
                    dbPath.parent?.let { Files.createDirectories(it) }
                }
            }
        }

        return configuredUrl
    }
}
