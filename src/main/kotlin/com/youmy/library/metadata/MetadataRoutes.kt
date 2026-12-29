package com.youmy.library.metadata

import com.youmy.auth.Permission
import com.youmy.library.ArtworkStore
import com.youmy.auth.currentUser
import com.youmy.auth.requirePermissions
import io.ktor.server.request.receive
import io.ktor.server.response.respond
import io.ktor.server.routing.*
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.*

private inline fun <reified T> decode(body: JsonObject): T = try {
    Json.decodeFromJsonElement<T>(body)
} catch (_: SerializationException) {
    invalid("Malformed metadata request")
}

internal fun Route.metadataRoutes(service: MetadataService, store: ArtworkStore) {
    requirePermissions(Permission.METADATA_EDIT) {
        for (kind in listOf("albums", "artists")) {
            get("/$kind/{id}/profile") {
                call.respond(service.profile(kind, call.parameters["id"]!!))
            }
            patch("/$kind/{id}/profile") {
                call.respond(service.editProfile(kind, call.parameters["id"]!!, decode(call.receive()), call.currentUser()))
            }
        }
        post("/tracks/{id}/writeback") {
            call.respond(service.writeback(call.parameters["id"]!!, decode(call.receive()), store, call.currentUser()))
        }
        get("/tracks/{id}/media") {
            call.respond(service.media(call.parameters["id"]!!))
        }
        put("/tracks/{id}/lyrics") {
            call.respond(service.saveLyrics(call.parameters["id"]!!, decode(call.receive()), call.currentUser()))
        }
        put("/tracks/{id}/cover") {
            call.respond(service.cover(call.parameters["id"]!!, decode(call.receive()), store, call.currentUser()))
        }
        put("/artists/{id}/avatar") {
            call.respond(service.artistAvatar(call.parameters["id"]!!, decode(call.receive()), store, call.currentUser()))
        }
        get("/artists/{id}/avatar/covers") {
            call.respond(service.artistAvatarCovers(call.parameters["id"]!!))
        }
        post("/tracks/selection") {
            call.respond(service.createSelection(decode<TrackSelectionRequest>(call.receive()), call.currentUser()))
        }
        post("/tracks/selection/page") {
            call.respond(service.selectionPage(decode<TrackSelectionPageRequest>(call.receive()), call.currentUser()))
        }
        post("/tracks/metadata/batch") {
            call.respond(service.getBatch(decode<TrackBatch>(call.receive()).ids))
        }
        patch("/tracks/metadata/batch") {
            call.respond(service.updateBatch(decode<MetadataBatch>(call.receive()).patches, call.currentUser()))
        }
        get("/tracks/{id}/metadata") {
            call.respond(service.get(call.parameters["id"]!!))
        }
        patch("/tracks/{id}/metadata") {
            call.respond(service.update(call.parameters["id"]!!, decode(call.receive()), call.currentUser()))
        }
        get("/libraries/settings/scraping-policy") {
            call.respond(service.policy())
        }
    }
    requirePermissions(Permission.SYSTEM_ADMIN) {
        put("/libraries/settings/scraping-policy") {
            call.respond(service.setPolicy(decode(call.receive()), call.currentUser()))
        }
    }
}
