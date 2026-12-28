package com.youmy.library.scraping

import com.youmy.auth.*
import io.ktor.http.*
import io.ktor.server.application.ApplicationCall
import io.ktor.server.request.receive
import io.ktor.server.response.*
import io.ktor.server.routing.*

private fun ApplicationCall.owner(revision: Long) = Owner(currentUser().userId, parameters["id"]!!, revision)

internal fun Route.scrapingRoutes(service: ScrapingService) {
    requirePermissions(Permission.PLUGINS_MANAGE) {
        post("/libraries/settings/metadata-providers/catalog") {
            call.respond(service.registry.catalog(call.receive(), call.currentUser()))
        }
        post("/libraries/settings/metadata-providers/install") {
            call.respond(service.registry.install(call.receive(), call.currentUser()))
        }
        get("/libraries/settings/metadata-providers") { call.respond(service.registry.providers(true)) }
        put("/libraries/settings/metadata-providers") {
            call.respond(service.registry.configure(call.receive(), call.currentUser()))
        }
    }
    requirePermissions(Permission.METADATA_EDIT) {
        get("/metadata/providers") { call.respond(service.registry.providers(false)) }
        route("/tracks/{id}/scrape") {
            post("/batch-preview") {
                call.respond(service.batch.preview(call.currentUser().userId, call.parameters["id"]!!, call.receive()))
            }
            post("/search") {
                val request = call.receive<Search>()
                call.respond(service.search(call.owner(request.revision), request))
            }
            post("/resolve") {
                val request = call.receive<Resolve>()
                call.respond(service.resolve(call.owner(request.revision), request.candidateId))
            }
            get("/covers/{key}") {
                val image = service.image(call.owner(call.request.queryParameters["revision"]?.toLongOrNull() ?: expired()),
                    call.parameters["key"]!!)
                call.response.header(HttpHeaders.CacheControl, "private, no-store")
                call.respondBytes(image.bytes, ContentType.parse(image.mime))
            }
            post("/preview") {
                val request = call.receive<Selection>()
                call.respond(service.preview(call.owner(request.revision), request))
            }
            post("/apply") {
                val request = call.receive<Apply>()
                call.respond(service.apply(call.owner(request.revision), request.previewId, call.currentUser()))
            }
        }
    }
}
