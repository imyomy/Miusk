package page.yomy

import io.ktor.client.call.body
import io.ktor.client.request.bearerAuth
import io.ktor.client.request.delete
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
import page.yomy.auth.AuthResponse
import page.yomy.auth.LoginRequest
import page.yomy.auth.RegisterRequest
import page.yomy.common.ApiErrorResponse
import page.yomy.downloads.*
import page.yomy.downloads.DownloadCopyStatus.*
import page.yomy.library.TrackPageResponse
import java.sql.DriverManager
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class DeviceDownloadsTest {
    private val a = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
    private val b = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
    private val digest = "ab".repeat(32)
    private val base = "/api/v1/downloads"

    private suspend fun LibraryFixture.login(device: String) = client.post("/api/v1/auth/login") {
        contentType(ContentType.Application.Json)
        header(HttpHeaders.UserAgent, "client-$device")
        setBody(LoginRequest("admin", "StrongPass123!", device))
    }.body<AuthResponse>()

    private suspend fun LibraryFixture.register() = client.post("/api/v1/auth/register") {
        contentType(ContentType.Application.Json)
        setBody(RegisterRequest("listener", "StrongPass123!", deviceId = a))
    }.body<AuthResponse>()

    private suspend fun LibraryFixture.submit(
        bearer: String,
        vararg items: DownloadCopyUpsertItem,
        account: String? = null,
    ) = client.post("$base/sync") {
        bearerAuth(bearer)
        contentType(ContentType.Application.Json)
        setBody(DownloadSyncRequest(account, items.toList()))
    }

    private suspend fun LibraryFixture.sync(bearer: String, item: DownloadCopyUpsertItem): DownloadSyncItemResult {
        val response = submit(bearer, item)
        assertEquals(HttpStatusCode.OK, response.status)
        return response.body<DownloadSyncResponse>().items.single()
    }

    private suspend fun LibraryFixture.remove(bearer: String, track: String, time: Long) =
        client.delete("$base/$track?clientUpdatedAt=$time") { bearerAuth(bearer) }

    @Test
    fun deviceWritesAreIndependentAndChangesIncludeTombstones() = withLibrary {
        scan()
        val track = get<TrackPageResponse>("tracks").items.single().id
        val first = login(a).accessToken
        val second = login(b).accessToken
        val item = DownloadCopyUpsertItem(track, QUEUED, clientUpdatedAt = 1)
        val initial = sync(first, item).copy
        assertEquals(HttpStatusCode.NotFound, remove(second, track, 2).status)
        val verified = sync(second, item.copy(status = VERIFIED, verifiedSha256 = digest, fileSize = 123)).copy
        assertEquals(initial.sequence + 1, verified.sequence)
        assertEquals(setOf(a, b), get<DownloadCopyPageResponse>("downloads?libraryId=$id").items.map { it.deviceId }.toSet())
        assertEquals(0L, get<DownloadCopyPageResponse>("downloads?libraryId=unknown").total)
        assertEquals(initial, get<DownloadCopyPageResponse>("downloads?deviceId=$a").items.single())
        val devices = get<DownloadDeviceListResponse>("downloads/devices").devices.associateBy { it.deviceId }
        assertEquals(1L, devices.getValue(a).pendingCount)
        assertEquals("client-$a", devices.getValue(a).lastUserAgent)
        assertEquals(1L, devices.getValue(b).verifiedCount)
        assertEquals(123L, devices.getValue(b).totalFileSizeBytes)
        val page = get<DownloadChangesPageResponse>("downloads/changes?limit=1")
        assertTrue(page.hasMore)
        assertEquals(initial.sequence, page.nextAfter)
        assertEquals(verified, get<DownloadChangesPageResponse>("downloads/changes?after=${page.nextAfter}").items.single())

        sync(first, item.copy(status = VERIFIED, verifiedSha256 = digest, clientUpdatedAt = 2))
        val removed = remove(first, track, 3).body<DownloadCopyResponse>()
        assertEquals(REMOVED, removed.status)
        assertFalse(removed.available)
        assertNull(removed.verifiedSha256)
        assertNull(removed.verifiedAt)
        assertEquals(removed, remove(first, track, 3).body<DownloadCopyResponse>())
        assertEquals(verified, get<DownloadCopyPageResponse>("downloads").items.single())
        assertEquals(removed, get<DownloadCopyPageResponse>("downloads?includeRemoved=true&status=REMOVED").items.single())
        val delta = get<DownloadChangesPageResponse>("downloads/changes?after=${verified.sequence}&deviceId=$a")
        assertEquals(removed, delta.items.single())
        assertFalse(delta.hasMore)
        assertEquals(removed.sequence, delta.nextAfter)
        assertEquals(DownloadSyncOutcome.STALE_IGNORED, sync(first, item).outcome)
        assertTrue(get<DownloadChangesPageResponse>("downloads/changes?after=${delta.nextAfter}").items.isEmpty())
    }

    @Test
    fun accountScopeAndSessionDeviceAreEnforced() = withLibrary {
        scan()
        val admin = login(a)
        val other = register()
        val track = get<TrackPageResponse>("tracks").items.single().id
        val item = DownloadCopyUpsertItem(track, DOWNLOADING, clientUpdatedAt = 1)
        sync(admin.accessToken, item)
        assertEquals(1L, get<DownloadCopyPageResponse>("downloads").total)
        assertEquals(0L, client.get(base) { bearerAuth(other.accessToken) }.body<DownloadCopyPageResponse>().total)
        assertTrue(client.get("$base/devices") { bearerAuth(other.accessToken) }.body<DownloadDeviceListResponse>().devices.isEmpty())
        assertTrue(client.get("$base/changes") { bearerAuth(other.accessToken) }.body<DownloadChangesPageResponse>().items.isEmpty())
        assertEquals(HttpStatusCode.Forbidden, submit(other.accessToken, item, account = admin.user.id).status)
        assertEquals(HttpStatusCode.NotFound, remove(other.accessToken, track, 2).status)
        for (response in listOf(submit(token, item), remove(token, track, 2))) {
            assertEquals(HttpStatusCode.BadRequest, response.status)
            assertEquals("DEVICE_ID_REQUIRED", response.body<ApiErrorResponse>().code)
        }
        assertEquals(HttpStatusCode.Unauthorized, client.get(base).status)
    }

    @Test
    fun verificationIsNormalizedBeforeRetryAndStaleDetection() = withLibrary {
        scan()
        val track = get<TrackPageResponse>("tracks").items.single().id
        val bearer = login(a).accessToken
        val item = DownloadCopyUpsertItem(
            track, VERIFIED, "transcoded", "opus", 160, 42, verifiedSha256 = digest,
            lastError = "previous failure", clientUpdatedAt = 10,
        )
        for (hash in listOf(null, digest.uppercase(), digest.drop(1), "x".repeat(64))) {
            assertEquals(HttpStatusCode.BadRequest, submit(bearer, item.copy(verifiedSha256 = hash)).status)
        }
        val unverified = sync(bearer, item.copy(status = UNVERIFIED, verifiedAt = 1, clientUpdatedAt = 1)).copy
        assertFalse(unverified.available)
        assertNull(unverified.verifiedSha256)
        assertNull(unverified.verifiedAt)
        val accepted = sync(bearer, item)
        assertEquals(DownloadSyncOutcome.APPLIED, accepted.outcome)
        assertTrue(accepted.copy.available)
        assertNull(accepted.copy.lastError)
        assertEquals(10L, accepted.copy.verifiedAt)
        val retry = sync(bearer, item)
        assertEquals(DownloadSyncOutcome.UNCHANGED, retry.outcome)
        assertEquals(accepted.copy, retry.copy)
        val stale = sync(bearer, item.copy(status = VERIFICATION_FAILED, clientUpdatedAt = 9))
        assertEquals(DownloadSyncOutcome.STALE_IGNORED, stale.outcome)
        assertEquals(accepted.copy, stale.copy)
        val failure = sync(bearer, item.copy(status = VERIFICATION_FAILED, verifiedAt = 10, clientUpdatedAt = 11)).copy
        assertEquals(accepted.copy.sequence + 1, failure.sequence)
        assertFalse(failure.available)
        assertNull(failure.verifiedSha256)
        assertNull(failure.verifiedAt)
        assertEquals(1L, get<DownloadDeviceListResponse>("downloads/devices").devices.single().failedCount)
    }

    @Test
    fun deleteAndSyncShareVersionChecksAndConflictsRollBackTheBatch() = withLibrary {
        scan()
        val track = get<TrackPageResponse>("tracks").items.single().id
        val bearer = login(a).accessToken
        val item = DownloadCopyUpsertItem(track, VERIFIED, fileSize = 12, verifiedSha256 = digest, clientUpdatedAt = 10)
        val original = sync(bearer, item).copy
        assertEquals(original, remove(bearer, track, 9).body<DownloadCopyResponse>())
        val tombstone = item.copy(status = REMOVED)
        val other = tombstone.copy(trackId = "offline")
        for (response in listOf(
            remove(bearer, track, 10),
            submit(bearer, other, item.copy(fileSize = 13)),
            submit(bearer, tombstone),
        )) {
            assertEquals(HttpStatusCode.Conflict, response.status)
            assertEquals("DOWNLOAD_VERSION_CONFLICT", response.body<ApiErrorResponse>().code)
        }
        assertEquals(original, get<DownloadChangesPageResponse>("downloads/changes").items.single())
        val deleted = remove(bearer, track, 11).body<DownloadCopyResponse>()
        assertEquals(original.sequence + 1, deleted.sequence)
        assertNull(deleted.fileSize)
        val retry = sync(bearer, tombstone.copy(clientUpdatedAt = 11))
        assertEquals(DownloadSyncOutcome.UNCHANGED, retry.outcome)
        assertEquals(deleted, retry.copy)
        assertEquals(HttpStatusCode.Conflict, submit(bearer, item.copy(clientUpdatedAt = 11)).status)
        val newer = sync(bearer, tombstone.copy(clientUpdatedAt = 12)).copy
        assertEquals(newer, remove(bearer, track, 12).body<DownloadCopyResponse>())
        assertEquals(newer, remove(bearer, track, 11).body<DownloadCopyResponse>())
    }

    @Test
    fun implicitDeleteAdvancesFutureClientVersionOnlyOnce() = withLibrary {
        scan()
        val track = get<TrackPageResponse>("tracks").items.single().id
        val bearer = login(a).accessToken
        val version = System.currentTimeMillis() + 60_000
        val original = sync(bearer, DownloadCopyUpsertItem(track, QUEUED, clientUpdatedAt = version)).copy
        suspend fun deleteNow() = client.delete("$base/$track") { bearerAuth(bearer) }.body<DownloadCopyResponse>()
        val deleted = deleteNow()
        assertEquals(REMOVED, deleted.status)
        assertEquals(version + 1, deleted.clientUpdatedAt)
        assertEquals(original.sequence + 1, deleted.sequence)
        assertEquals(deleted, deleteNow())
    }

    @Test
    fun summariesCountEachCopyOnceAndUseOnlyTheLatestOwnSession() = withLibrary {
        scan()
        val track = get<TrackPageResponse>("tracks").items.single()
        val first = login(a)
        login(a)
        register()
        val second = login(b)
        execute("UPDATE user_sessions SET user_agent = 'latest', last_used_at = 5000000000000 WHERE id = '${first.sessionId}'")
        val item = DownloadCopyUpsertItem(track.id, VERIFIED, fileSize = 70, verifiedSha256 = digest, clientUpdatedAt = 1)
        sync(first.accessToken, item.copy(sourceEtag = "old"))
        sync(first.accessToken, item.copy(trackId = "gone", status = REMOVED))
        sync(second.accessToken, item.copy(status = REMOVED))
        val devices = get<DownloadDeviceListResponse>("downloads/devices").devices
        assertEquals(2, devices.size)
        val active = devices.single { it.deviceId == a }
        assertEquals("latest", active.lastUserAgent)
        assertEquals(1L, active.verifiedCount)
        assertEquals(70L, active.totalFileSizeBytes)
        assertEquals(1L, active.sourceInvalidCount)
        val removed = devices.single { it.deviceId == b }
        assertEquals(0L, removed.verifiedCount + removed.pendingCount + removed.failedCount)
        assertEquals(0L, removed.totalFileSizeBytes)
        assertEquals(0L, removed.sourceInvalidCount)
    }

    @Test
    fun invalidBatchesAreAtomicAndQueryParametersAreStrict() = withLibrary {
        scan()
        val bearer = login(a).accessToken
        val track = get<TrackPageResponse>("tracks").items.single().id
        val item = DownloadCopyUpsertItem(track, VERIFIED, verifiedSha256 = digest, clientUpdatedAt = 1)
        val missing = item.copy(trackId = "unknown")
        assertEquals(HttpStatusCode.NotFound, submit(bearer, item, missing).status)
        assertEquals(HttpStatusCode.BadRequest, submit(bearer).status)
        assertEquals(HttpStatusCode.BadRequest, submit(bearer, item, item).status)
        for (invalid in listOf(
            item.copy(trackId = " "), item.copy(trackId = "a".repeat(37)), item.copy(delivery = "bad"),
            item.copy(outputFormat = "bad"), item.copy(bitrateKbps = 10001), item.copy(fileSize = -1),
            item.copy(clientUpdatedAt = 0), item.copy(verifiedAt = 253402300800000L),
            item.copy(sourceEtag = "a".repeat(129)), item.copy(lastError = "b".repeat(256)),
        )) assertEquals(HttpStatusCode.BadRequest, submit(bearer, invalid).status)
        for (path in listOf("?deviceId=1", "?includeRemoved=1", "?status=BAD", "?offset=-1", "/changes?after=-1", "/changes?limit=0")) {
            assertEquals(HttpStatusCode.BadRequest, client.get("$base$path") { bearerAuth(bearer) }.status)
        }
        assertEquals(0L, get<DownloadCopyPageResponse>("downloads?includeRemoved=true").total)
        val batch = submit(bearer, item, missing.copy(status = REMOVED)).body<DownloadSyncResponse>()
        assertEquals(listOf(1L, 2L), batch.items.map { it.copy.sequence })
    }

    @Test
    fun fullOfflineBatchRetriesDoNotAdvanceTheCursor() = withLibrary {
        val bearer = login(a).accessToken
        val items = Array(200) { DownloadCopyUpsertItem("offline-$it", REMOVED, clientUpdatedAt = 100) }
        val extra = DownloadCopyUpsertItem("overflow", REMOVED, clientUpdatedAt = 100)
        assertEquals(HttpStatusCode.BadRequest, submit(bearer, *items, extra).status)
        val applied = submit(bearer, *items).body<DownloadSyncResponse>()
        assertEquals((1L..200L).toList(), applied.items.map { it.copy.sequence })
        val retry = submit(bearer, *items).body<DownloadSyncResponse>()
        assertTrue(retry.items.all { it.outcome == DownloadSyncOutcome.UNCHANGED })
        val changes = get<DownloadChangesPageResponse>("downloads/changes?limit=500")
        assertEquals(applied.items.map { it.copy }, changes.items)
        assertEquals(200L, changes.nextAfter)
        assertFalse(changes.hasMore)
        val page = get<DownloadCopyPageResponse>("downloads?includeRemoved=true&offset=199&limit=500")
        assertEquals(200, page.limit)
        assertEquals(200L, page.total)
        assertEquals("offline-99", page.items.single().trackId)
    }

    @Test
    fun sourceChangesAdvanceEachAccountAndDeviceWithoutTouchingTombstones() = withLibrary {
        scan()
        val track = get<TrackPageResponse>("tracks").items.single().id
        val first = login(a).accessToken
        val second = login(b).accessToken
        val other = register().accessToken
        val item = DownloadCopyUpsertItem(track, QUEUED, clientUpdatedAt = 1)
        sync(first, item)
        sync(second, item)
        sync(other, item)
        execute("UPDATE tracks SET file_size = file_size")
        assertTrue(get<DownloadChangesPageResponse>("downloads/changes?after=2").items.isEmpty())
        execute("UPDATE tracks SET missing_since = 1")
        val changes = get<DownloadChangesPageResponse>("downloads/changes?after=2")
        assertEquals(listOf(3L, 4L), changes.items.map { it.sequence })
        assertEquals(setOf(a, b), changes.items.map { it.deviceId }.toSet())
        val otherChanges = client.get("$base/changes?after=1") { bearerAuth(other) }.body<DownloadChangesPageResponse>()
        assertEquals(2L, otherChanges.items.single().sequence)
        val removed = remove(first, track, 2).body<DownloadCopyResponse>()
        execute("UPDATE tracks SET missing_since = NULL")
        assertEquals(b, get<DownloadChangesPageResponse>("downloads/changes?after=${removed.sequence}").items.single().deviceId)
    }

    @Test
    fun catalogInvalidationPreservesCopiesUntilAccountDeletion() = withLibrary {
        scan()
        val track = get<TrackPageResponse>("tracks").items.single()
        val owner = register()
        val bearer = owner.accessToken
        val item = DownloadCopyUpsertItem(
            track.id, VERIFIED, verifiedSha256 = digest, clientUpdatedAt = 10,
            sourceEtag = "\"${track.id}-${track.fileSize}-${track.fileMtimeMs}\"",
        )
        suspend fun copy() = client.get(base) { bearerAuth(bearer) }.body<DownloadCopyPageResponse>().items.single()
        val initial = sync(bearer, item).copy
        assertEquals(DownloadSourceStatus.AVAILABLE, initial.sourceStatus)
        suspend fun changedAfter(previous: DownloadCopyResponse, expected: DownloadSourceStatus): DownloadCopyResponse {
            val current = copy()
            assertEquals(expected, current.sourceStatus)
            assertTrue(current.sequence > previous.sequence)
            assertEquals(initial.clientUpdatedAt, current.clientUpdatedAt)
            assertTrue(current.available)
            val page = client.get("$base/changes?after=${previous.sequence}") {
                bearerAuth(bearer)
            }.body<DownloadChangesPageResponse>()
            assertEquals(current, page.items.single())
            assertEquals(current.sequence, page.nextAfter)
            val devices = client.get("$base/devices") { bearerAuth(bearer) }.body<DownloadDeviceListResponse>()
            val invalid = if (expected == DownloadSourceStatus.AVAILABLE) 0L else 1L
            assertEquals(invalid, devices.devices.single().sourceInvalidCount)
            return current
        }
        execute("UPDATE tracks SET missing_since = 1")
        val missing = changedAfter(initial, DownloadSourceStatus.SOURCE_MISSING)
        assertEquals(1L, missing.track?.missingSince)
        execute("UPDATE tracks SET missing_since = NULL")
        val restored = changedAfter(missing, DownloadSourceStatus.AVAILABLE)
        execute("UPDATE tracks SET file_size = file_size + 1")
        val changed = changedAfter(restored, DownloadSourceStatus.SOURCE_CHANGED)
        assertEquals(HttpStatusCode.OK, client.delete("/api/v1/libraries/$id") { bearerAuth(token) }.status)
        val removed = changedAfter(changed, DownloadSourceStatus.SOURCE_REMOVED)
        assertNull(removed.track)
        val failed = sync(bearer, item.copy(status = VERIFICATION_FAILED, clientUpdatedAt = 11))
        assertEquals(DownloadSyncOutcome.APPLIED, failed.outcome)
        assertEquals(HttpStatusCode.OK, client.delete("/api/v1/admin/users/${owner.user.id}") { bearerAuth(token) }.status)
        DriverManager.getConnection("jdbc:sqlite:${music.parent.resolve("data/miusk.db")}").use { db ->
            db.createStatement().use { statement ->
                statement.executeQuery("SELECT COUNT(*) FROM device_track_downloads").use {
                    assertTrue(it.next())
                    assertEquals(0, it.getInt(1))
                }
            }
        }
    }
}
