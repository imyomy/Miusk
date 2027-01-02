package page.yomy.downloads

import io.ktor.http.HttpStatusCode
import io.ktor.http.Parameters
import io.ktor.server.request.receive
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.delete
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.route
import page.yomy.auth.Permission
import page.yomy.auth.currentUser
import page.yomy.auth.requirePermissions
import page.yomy.common.ValidationException
import page.yomy.common.pageLimit
import page.yomy.common.pageOffset

fun Route.configureDownloadsRoutes(service: DownloadsService) {
    route("/api/v1/downloads") {
        requirePermissions(Permission.LIBRARY_READ) {
            /**
             * Lists account copies across devices, excluding removed copies by default.
             */
            get {
                val query = call.request.queryParameters
                val status = query["status"]?.trim()?.takeIf { it.isNotEmpty() }?.let { raw ->
                    DownloadCopyStatus.entries.find { it.name.equals(raw, ignoreCase = true) }
                        ?: throw ValidationException("Invalid status")
                }
                val includeRemoved = query["includeRemoved"]?.trim()?.takeIf { it.isNotEmpty() }?.let {
                    it.toBooleanStrictOrNull() ?: throw ValidationException("Invalid includeRemoved")
                } ?: false
                val page = service.list(
                    call.currentUser().userId,
                    query.deviceId(),
                    status,
                    query["libraryId"]?.trim()?.takeIf { it.isNotEmpty() },
                    query["trackId"]?.trim()?.takeIf { it.isNotEmpty() },
                    includeRemoved,
                    query.pageLimit(50).coerceAtMost(200),
                    query.pageOffset(),
                )
                call.respond(HttpStatusCode.OK, page)
            }

            /**
             * Summarizes verification, storage and source invalidation by device for this account.
             */
            get("/devices") {
                call.respond(HttpStatusCode.OK, service.devices(call.currentUser().userId))
            }

            /**
             * Returns the latest copy states, including tombstones, after an exclusive account cursor.
             */
            get("/changes") {
                val query = call.request.queryParameters
                val page = service.changes(
                    call.currentUser().userId, query.deviceId(), query.pageOffset("after"), query.pageLimit(100).coerceAtMost(200),
                )
                call.respond(HttpStatusCode.OK, page)
            }

            /**
             * Atomically reconciles up to 200 offline updates for the session device.
             * Older versions are ignored. Conflicting content at the same clientUpdatedAt
             * rejects the entire batch with 409 DOWNLOAD_VERSION_CONFLICT.
             */
            post("/sync") {
                call.respond(HttpStatusCode.OK, service.sync(call.currentUser(), call.receive<DownloadSyncRequest>()))
            }

            /**
             * Records the same tombstone as a REMOVED sync item. An older clientUpdatedAt
             * returns the current copy. A matching active version returns 409 DOWNLOAD_VERSION_CONFLICT.
             * Omitting clientUpdatedAt advances the version once unless already removed.
             */
            delete("/{trackId}") {
                val trackId = call.parameters["trackId"] ?: throw ValidationException("trackId is required")
                val time = call.request.queryParameters["clientUpdatedAt"]?.let {
                    it.toLongOrNull() ?: throw ValidationException("Invalid clientUpdatedAt")
                }
                call.respond(HttpStatusCode.OK, service.remove(call.currentUser(), trackId, time))
            }
        }
    }
}

private val devicePattern = Regex("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")

private fun Parameters.deviceId() = this["deviceId"]?.trim()?.takeIf { it.isNotEmpty() }?.lowercase()?.also {
    if (!devicePattern.matches(it)) throw ValidationException("deviceId must be a UUID")
}
