package page.yomy

import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.request.bearerAuth
import io.ktor.client.request.get
import io.ktor.client.request.head
import io.ktor.client.request.patch
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
import kotlinx.coroutines.delay
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import page.yomy.auth.AuthResponse
import page.yomy.auth.CreateApiKeyRequest
import page.yomy.auth.CreatedApiKeyResponse
import page.yomy.auth.RegisterRequest
import page.yomy.auth.UpdateProfileRequest
import page.yomy.library.LibraryListResponse
import page.yomy.library.ScanJobDetailResponse
import page.yomy.library.ScanJobResponse
import page.yomy.library.ScanStatus
import page.yomy.library.TrackPageResponse
import page.yomy.library.TriggerScanRequest
import java.awt.Color
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.file.Files
import java.nio.file.Path
import java.util.Base64
import javax.imageio.ImageIO
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class OpenSubsonicExtendedEndpointsTest {

    @Test
    fun topSongsRanksAllTracksBeforeLimitingAndKeepsAccountsSeparate() = withLibrary {
        scan()
        val played = get<TrackPageResponse>("tracks").items.single()
        // Put the only played track beyond the first 500 by release year.
        execute("""
            WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i + 1 FROM n WHERE i < 500)
            INSERT INTO tracks (id, library_id, relative_path, title, sort_title, year, created_at, updated_at)
            SELECT 'extra-' || i, '$id', i || '.wav', 'New', 'New', 2024, 1, 1 FROM n
        """)
        execute("""
            INSERT INTO track_artists (track_id, artist_id)
            SELECT tracks.id, artists.id FROM tracks CROSS JOIN artists WHERE tracks.id LIKE 'extra-%'
        """)
        execute("UPDATE artists SET aliases = 'Other' || char(10) || 'Alias'")
        val (_, first) = registerWithApiKey(client, "listener1", "First")
        val (_, second) = registerWithApiKey(client, "listener2", "Second")
        parseSubsonicJson(client.get("/rest/scrobble?apiKey=$first&f=json&id=${played.id}").bodyAsText())
        suspend fun top(key: String, artist: String) = parseSubsonicJson(
            client.get("/rest/getTopSongs?apiKey=$key&f=json&artist=$artist&count=1").bodyAsText(),
        )["topSongs"]!!.jsonObject["song"]!!.jsonArray
        assertEquals(played.id, top(first, "Artist%20One").single().jsonObject["id"]!!.jsonPrimitive.content)
        assertEquals(played.id, top(first, "alias").single().jsonObject["id"]!!.jsonPrimitive.content)
        assertTrue(top(first, "lias").isEmpty())
        assertNull(top(second, "Artist%20One").single().jsonObject["playCount"])
    }

    @Test
    fun `scrobble submission false populates nowPlaying with user isolation and submission true clears it`() =
        withTempDataDir { tempDir ->
            val musicDir = seedTestLibrary(tempDir)
            testMiuskApplication(
                dataDir = tempDir.resolve("data"),
                overrides = mapOf("miusk.paths.musicDir" to musicDir.toAbsolutePath().toString()),
            ) {
                val client = jsonClient()
                val (adminAuth, adminKey) = registerWithApiKey(client, "admin", "AdminClient")
                val (_, memberKey) = registerWithApiKey(client, "member", "MemberClient")
                scanDefaultLibrary(client, adminAuth.accessToken)

                val coltraneId = findArtistId(client, adminKey, "John Coltrane")
                val blueTrainAlbumId = parseSubsonicJson(
                    client.get("/rest/getArtist?apiKey=$adminKey&f=json&id=$coltraneId").bodyAsText(),
                )["artist"]!!.jsonObject["album"]!!.jsonArray.single().jsonObject["id"]!!.jsonPrimitive.content
                val blueTrainSongs = parseSubsonicJson(
                    client.get("/rest/getAlbum?apiKey=$adminKey&f=json&id=$blueTrainAlbumId").bodyAsText(),
                )["album"]!!.jsonObject["song"]!!.jsonArray
                val blueTrackId = blueTrainSongs.first { it.jsonObject["title"]!!.jsonPrimitive.content == "Blue Train" }
                    .jsonObject["id"]!!.jsonPrimitive.content
                val lazyTrackId = blueTrainSongs.first { it.jsonObject["title"]!!.jsonPrimitive.content == "Lazy Bird" }
                    .jsonObject["id"]!!.jsonPrimitive.content

                // Start playing Blue Train as admin with client "PlayerA"
                parseSubsonicJson(
                    client.get("/rest/scrobble?apiKey=$adminKey&f=json&id=$blueTrackId&submission=false&c=PlayerA")
                        .bodyAsText(),
                )
                // Record a second player "PlayerB" also playing Blue Train
                parseSubsonicJson(
                    client.post("/rest/scrobble.view") {
                        contentType(ContentType.Application.FormUrlEncoded)
                        setBody("apiKey=$adminKey&f=json&id=$blueTrackId&submission=false&c=PlayerB")
                    }.bodyAsText(),
                )

                val adminNowPlaying = parseSubsonicJson(
                    client.get("/rest/getNowPlaying?apiKey=$adminKey&f=json").bodyAsText(),
                )["nowPlaying"]!!.jsonObject["entry"]!!.jsonArray
                assertEquals(2, adminNowPlaying.size)
                assertEquals(blueTrackId, adminNowPlaying[0].jsonObject["id"]!!.jsonPrimitive.content)
                assertEquals("admin", adminNowPlaying[0].jsonObject["username"]!!.jsonPrimitive.content)
                assertEquals("PlayerB", adminNowPlaying[0].jsonObject["playerName"]!!.jsonPrimitive.content)
                assertNotNull(adminNowPlaying[0].jsonObject["playerId"])
                assertEquals(0, adminNowPlaying[0].jsonObject["minutesAgo"]!!.jsonPrimitive.int)

                val nowPlayingXml = client.get("/rest/getNowPlaying.view?apiKey=$adminKey").bodyAsText()
                assertTrue(nowPlayingXml.contains("<nowPlaying>"))
                assertTrue(nowPlayingXml.contains("playerName=\"PlayerA\""))
                assertTrue(nowPlayingXml.contains("username=\"admin\""))

                // Strict account isolation: member must not see admin's now playing entries
                val memberNowPlaying = parseSubsonicJson(
                    client.get("/rest/getNowPlaying?apiKey=$memberKey&f=json").bodyAsText(),
                )["nowPlaying"]!!.jsonObject["entry"]!!.jsonArray
                assertTrue(memberNowPlaying.isEmpty())

                // submission=true from PlayerA clears ONLY PlayerA, leaving PlayerB playing the same track
                parseSubsonicJson(
                    client.get("/rest/scrobble?apiKey=$adminKey&f=json&id=$blueTrackId&submission=true&time=1700000001000&c=PlayerA")
                        .bodyAsText(),
                )
                val afterPlayerAClear = parseSubsonicJson(
                    client.get("/rest/getNowPlaying?apiKey=$adminKey&f=json").bodyAsText(),
                )["nowPlaying"]!!.jsonObject["entry"]!!.jsonArray
                assertEquals(1, afterPlayerAClear.size)
                assertEquals("PlayerB", afterPlayerAClear.single().jsonObject["playerName"]!!.jsonPrimitive.content)
                assertEquals(blueTrackId, afterPlayerAClear.single().jsonObject["id"]!!.jsonPrimitive.content)

                // Missing c normalizes consistently to "default" on both submission=false and submission=true
                parseSubsonicJson(
                    client.get("/rest/scrobble?apiKey=$adminKey&f=json&id=$lazyTrackId&submission=false")
                        .bodyAsText(),
                )
                val withDefaultPlayer = parseSubsonicJson(
                    client.get("/rest/getNowPlaying?apiKey=$adminKey&f=json").bodyAsText(),
                )["nowPlaying"]!!.jsonObject["entry"]!!.jsonArray
                assertEquals(2, withDefaultPlayer.size)
                assertEquals("default", withDefaultPlayer[0].jsonObject["playerName"]!!.jsonPrimitive.content)
                assertEquals(lazyTrackId, withDefaultPlayer[0].jsonObject["id"]!!.jsonPrimitive.content)

                //submission=true with different trackId does not clear PlayerB; blank c clears default only
                parseSubsonicJson(
                    client.get("/rest/scrobble?apiKey=$adminKey&f=json&id=$lazyTrackId&submission=true&time=1700000002000&c=PlayerB")
                        .bodyAsText(),
                )
                parseSubsonicJson(
                    client.get("/rest/scrobble?apiKey=$adminKey&f=json&id=$lazyTrackId&submission=true&time=1700000003000&c=%20")
                        .bodyAsText(),
                )
                val afterDefaultClear = parseSubsonicJson(
                    client.get("/rest/getNowPlaying?apiKey=$adminKey&f=json").bodyAsText(),
                )["nowPlaying"]!!.jsonObject["entry"]!!.jsonArray
                assertEquals(1, afterDefaultClear.size)
                assertEquals("PlayerB", afterDefaultClear.single().jsonObject["playerName"]!!.jsonPrimitive.content)
                assertEquals(blueTrackId, afterDefaultClear.single().jsonObject["id"]!!.jsonPrimitive.content)
            }
        }

    @Test
    fun `scanStatus and startScan enforce admin authorization and return json and xml`() =
        withTempDataDir { tempDir ->
            val musicDir = seedTestLibrary(tempDir)
            testMiuskApplication(
                dataDir = tempDir.resolve("data"),
                overrides = mapOf("miusk.paths.musicDir" to musicDir.toAbsolutePath().toString()),
            ) {
                val client = jsonClient()
                val (adminAuth, adminKey) = registerWithApiKey(client, "admin", "AdminClient")
                val (_, memberKey) = registerWithApiKey(client, "member", "MemberClient")
                scanDefaultLibrary(client, adminAuth.accessToken)

                val statusJson = parseSubsonicJson(
                    client.get("/rest/getScanStatus?apiKey=$memberKey&f=json").bodyAsText(),
                )["scanStatus"]!!.jsonObject
                assertFalse(statusJson["scanning"]!!.jsonPrimitive.boolean)
                assertEquals(3L, statusJson["count"]!!.jsonPrimitive.long)
                assertEquals(1, statusJson["folderCount"]!!.jsonPrimitive.int)
                assertNotNull(statusJson["lastScan"])

                val statusXml = client.get("/rest/getScanStatus.view?apiKey=$adminKey").bodyAsText()
                assertTrue(statusXml.contains("<scanStatus "))
                assertTrue(statusXml.contains("count=\"3\""))
                assertTrue(statusXml.contains("folderCount=\"1\""))

                // Non-admin cannot start scan
                val forbidden = parseSubsonicJson(
                    client.get("/rest/startScan?apiKey=$memberKey&f=json").bodyAsText(),
                    expectOk = false,
                )
                assertEquals(50, forbidden["error"]!!.jsonObject["code"]!!.jsonPrimitive.int)

                // Admin can start scan (GET JSON + POST XML)
                val started = parseSubsonicJson(
                    client.get("/rest/startScan?apiKey=$adminKey&f=json").bodyAsText(),
                )["scanStatus"]!!.jsonObject
                assertEquals(1, started["folderCount"]!!.jsonPrimitive.int)
                val startedXml = client.post("/rest/startScan.view") {
                    contentType(ContentType.Application.FormUrlEncoded)
                    setBody("apiKey=$adminKey")
                }.bodyAsText()
                assertTrue(startedXml.contains("status=\"ok\""))
                assertTrue(startedXml.contains("<scanStatus "))
            }
        }

    @Test
    fun `artistInfo2 albumInfo2 topSongs and plain getLyrics return json and xml`() =
        withTempDataDir { tempDir ->
            val musicDir = seedTestLibrary(tempDir)
            testMiuskApplication(
                dataDir = tempDir.resolve("data"),
                overrides = mapOf("miusk.paths.musicDir" to musicDir.toAbsolutePath().toString()),
            ) {
                val client = jsonClient()
                val (adminAuth, adminKey) = registerWithApiKey(client, "admin", "AdminClient")
                scanDefaultLibrary(client, adminAuth.accessToken)

                val coltraneId = findArtistId(client, adminKey, "John Coltrane")
                val profileJson = Json.parseToJsonElement(
                    client.get("/api/v1/artists/$coltraneId/profile") {
                        bearerAuth(adminAuth.accessToken)
                    }.bodyAsText(),
                ).jsonObject
                val bioText = "Tenor & soprano saxophonist <jazz pioneer>"
                client.patch("/api/v1/artists/$coltraneId/profile") {
                    bearerAuth(adminAuth.accessToken)
                    contentType(ContentType.Application.Json)
                    setBody(
                        buildJsonObject {
                            put("revision", profileJson["revision"]!!.jsonPrimitive.long)
                            put("preview", profileJson["preview"]!!.jsonPrimitive.content)
                            putJsonObject("changes") {
                                put("biography", bioText)
                            }
                        }.toString(),
                    )
                }.also { assertEquals(HttpStatusCode.OK, it.status) }

                // getArtistInfo2 JSON + XML escaping + empty similarArtist
                val artistInfo = parseSubsonicJson(
                    client.get("/rest/getArtistInfo2?apiKey=$adminKey&f=json&id=$coltraneId").bodyAsText(),
                )["artistInfo2"]!!.jsonObject
                assertEquals(bioText, artistInfo["biography"]!!.jsonPrimitive.content)
                assertTrue(artistInfo["similarArtist"]!!.jsonArray.isEmpty())
                assertNull(artistInfo["smallImageUrl"])
                assertNull(artistInfo["mediumImageUrl"])
                assertNull(artistInfo["largeImageUrl"])

                val artistInfoXml = client.get("/rest/getArtistInfo2.view?apiKey=$adminKey&id=$coltraneId").bodyAsText()
                assertTrue(artistInfoXml.contains("<artistInfo2>"))
                assertTrue(
                    artistInfoXml.contains(
                        "<biography>Tenor &amp; soprano saxophonist &lt;jazz pioneer&gt;</biography>",
                    ),
                )

                val missingArtistInfo = parseSubsonicJson(
                    client.get("/rest/getArtistInfo2?apiKey=$adminKey&f=json&id=missing").bodyAsText(),
                    expectOk = false,
                )
                assertEquals(70, missingArtistInfo["error"]!!.jsonObject["code"]!!.jsonPrimitive.int)

                val noArtistId = parseSubsonicJson(
                    client.get("/rest/getArtistInfo2?apiKey=$adminKey&f=json").bodyAsText(),
                    expectOk = false,
                )
                assertEquals(10, noArtistId["error"]!!.jsonObject["code"]!!.jsonPrimitive.int)

                // getAlbumInfo2 JSON + XML + errors
                val blueTrainAlbumId = parseSubsonicJson(
                    client.get("/rest/getArtist?apiKey=$adminKey&f=json&id=$coltraneId").bodyAsText(),
                )["artist"]!!.jsonObject["album"]!!.jsonArray.single().jsonObject["id"]!!.jsonPrimitive.content
                val albumInfoJson = parseSubsonicJson(
                    client.get("/rest/getAlbumInfo2?apiKey=$adminKey&f=json&id=$blueTrainAlbumId").bodyAsText(),
                )
                assertNotNull(albumInfoJson["albumInfo"]?.jsonObject)
                val albumInfoXml = client.get("/rest/getAlbumInfo2.view?apiKey=$adminKey&id=$blueTrainAlbumId").bodyAsText()
                assertTrue(albumInfoXml.contains("<albumInfo"))

                val missingAlbumInfo = parseSubsonicJson(
                    client.get("/rest/getAlbumInfo2?apiKey=$adminKey&f=json&id=missing").bodyAsText(),
                    expectOk = false,
                )
                assertEquals(70, missingAlbumInfo["error"]!!.jsonObject["code"]!!.jsonPrimitive.int)

                // getTopSongs ordered by play count descending
                val albumSongs = parseSubsonicJson(
                    client.get("/rest/getAlbum?apiKey=$adminKey&f=json&id=$blueTrainAlbumId").bodyAsText(),
                )["album"]!!.jsonObject["song"]!!.jsonArray
                val lazyTrackId = albumSongs.first { it.jsonObject["title"]!!.jsonPrimitive.content == "Lazy Bird" }
                    .jsonObject["id"]!!.jsonPrimitive.content
                parseSubsonicJson(
                    client.get("/rest/scrobble?apiKey=$adminKey&f=json&id=$lazyTrackId&submission=true&time=1700000001000")
                        .bodyAsText(),
                )
                parseSubsonicJson(
                    client.get("/rest/scrobble?apiKey=$adminKey&f=json&id=$lazyTrackId&submission=true&time=1700000002000")
                        .bodyAsText(),
                )

                val topSongs = parseSubsonicJson(
                    client.get("/rest/getTopSongs?apiKey=$adminKey&f=json&artist=John%20Coltrane&count=2").bodyAsText(),
                )["topSongs"]!!.jsonObject["song"]!!.jsonArray
                assertEquals(2, topSongs.size)
                assertEquals(lazyTrackId, topSongs[0].jsonObject["id"]!!.jsonPrimitive.content)
                assertEquals(2, topSongs[0].jsonObject["playCount"]!!.jsonPrimitive.int)

                val topSongsXml = client.get("/rest/getTopSongs.view?apiKey=$adminKey&artist=John%20Coltrane").bodyAsText()
                assertTrue(topSongsXml.contains("<topSongs>"))
                assertTrue(topSongsXml.contains("title=\"Lazy Bird\""))

                val unknownTopSongs = parseSubsonicJson(
                    client.get("/rest/getTopSongs?apiKey=$adminKey&f=json&artist=NoSuchArtist").bodyAsText(),
                )["topSongs"]!!.jsonObject["song"]!!.jsonArray
                assertTrue(unknownTopSongs.isEmpty())

                val missingArtistParam = parseSubsonicJson(
                    client.get("/rest/getTopSongs?apiKey=$adminKey&f=json").bodyAsText(),
                    expectOk = false,
                )
                assertEquals(10, missingArtistParam["error"]!!.jsonObject["code"]!!.jsonPrimitive.int)

                // getLyrics strips LRC metadata & timestamps in JSON and XML
                val lyricsJson = parseSubsonicJson(
                    client.get("/rest/getLyrics?apiKey=$adminKey&f=json&artist=John%20Coltrane&title=Blue%20Train")
                        .bodyAsText(),
                )["lyrics"]!!.jsonObject
                assertEquals("John Coltrane", lyricsJson["artist"]!!.jsonPrimitive.content)
                assertEquals("Blue Train", lyricsJson["title"]!!.jsonPrimitive.content)
                assertEquals("First and chorus\nSecond line", lyricsJson["value"]!!.jsonPrimitive.content)

                val lyricsXml = client.get("/rest/getLyrics.view?apiKey=$adminKey&artist=John%20Coltrane&title=Blue%20Train")
                    .bodyAsText()
                assertTrue(lyricsXml.contains("<lyrics artist=\"John Coltrane\" title=\"Blue Train\">First and chorus\nSecond line</lyrics>"))

                // Missing lyrics & title/artist mismatches return empty lyrics element with status=ok
                val emptyLyrics = parseSubsonicJson(
                    client.get("/rest/getLyrics?apiKey=$adminKey&f=json&artist=Nobody&title=Nothing").bodyAsText(),
                )["lyrics"]!!.jsonObject
                assertNull(emptyLyrics["value"])
                val titleMismatchLyrics = parseSubsonicJson(
                    client.get("/rest/getLyrics?apiKey=$adminKey&f=json&artist=John%20Coltrane&title=Wrong%20Title")
                        .bodyAsText(),
                )["lyrics"]!!.jsonObject
                assertNull(titleMismatchLyrics["value"])
                val artistMismatchLyrics = parseSubsonicJson(
                    client.get("/rest/getLyrics?apiKey=$adminKey&f=json&artist=Alice%20Keys&title=Blue%20Train")
                        .bodyAsText(),
                )["lyrics"]!!.jsonObject
                assertNull(artistMismatchLyrics["value"])
                val emptyLyricsXml = client.get("/rest/getLyrics.view?apiKey=$adminKey").bodyAsText()
                assertTrue(emptyLyricsXml.contains("status=\"ok\""))
                assertTrue(emptyLyricsXml.contains("<lyrics/>"))
                val mismatchXml = client.get("/rest/getLyrics.view?apiKey=$adminKey&artist=John%20Coltrane&title=Wrong%20Title")
                    .bodyAsText()
                assertTrue(mismatchXml.contains("status=\"ok\""))
                assertTrue(mismatchXml.contains("<lyrics/>"))
            }
        }

    @Test
    fun `getAvatar and getUsers enforce auth rules and serve jpeg on GET and HEAD`() =
        withTempDataDir { tempDir ->
            val musicDir = seedTestLibrary(tempDir)
            testMiuskApplication(
                dataDir = tempDir.resolve("data"),
                overrides = mapOf("miusk.paths.musicDir" to musicDir.toAbsolutePath().toString()),
            ) {
                val client = jsonClient()
                val (adminAuth, adminKey) = registerWithApiKey(client, "admin", "AdminClient")
                val (memberAuth, memberKey) = registerWithApiKey(client, "member", "MemberClient")

                // Upload avatar for member
                val png = ByteArrayOutputStream().also { out ->
                    ImageIO.write(BufferedImage(64, 64, BufferedImage.TYPE_INT_RGB), "png", out)
                }.toByteArray()
                val encoded = Base64.getEncoder().encodeToString(png)
                client.patch("/api/v1/auth/me") {
                    bearerAuth(memberAuth.accessToken)
                    contentType(ContentType.Application.Json)
                    setBody(UpdateProfileRequest(avatarBase64 = encoded))
                }.also { assertEquals(HttpStatusCode.OK, it.status) }

                // Member can fetch own avatar (GET + HEAD)
                val memberGet = client.get("/rest/getAvatar?apiKey=$memberKey&username=member")
                assertEquals(HttpStatusCode.OK, memberGet.status)
                assertEquals(ContentType.Image.JPEG, memberGet.contentType())
                assertEquals("private, no-cache", memberGet.headers[HttpHeaders.CacheControl])
                assertEquals("nosniff", memberGet.headers["X-Content-Type-Options"])
                assertEquals("default-src 'none'; sandbox", memberGet.headers["Content-Security-Policy"])
                val bytes = memberGet.body<ByteArray>()
                assertTrue(bytes.isNotEmpty())

                val memberHead = client.head("/rest/getAvatar.view?apiKey=$memberKey&username=member")
                assertEquals(HttpStatusCode.OK, memberHead.status)
                assertEquals(ContentType.Image.JPEG, memberHead.contentType())
                assertEquals(bytes.size.toLong(), memberHead.headers[HttpHeaders.ContentLength]?.toLong())

                // Admin can fetch member's avatar
                val adminFetchMember = client.get("/rest/getAvatar?apiKey=$adminKey&username=member")
                assertEquals(HttpStatusCode.OK, adminFetchMember.status)
                assertContentEquals(bytes, adminFetchMember.body<ByteArray>())

                // Member cannot fetch admin's avatar (error 50)
                val memberDenied = parseSubsonicJson(
                    client.get("/rest/getAvatar?apiKey=$memberKey&f=json&username=admin").bodyAsText(),
                    expectOk = false,
                )
                assertEquals(50, memberDenied["error"]!!.jsonObject["code"]!!.jsonPrimitive.int)

                // Admin has no avatar and no email -> error 70
                val missingAvatar = parseSubsonicJson(
                    client.get("/rest/getAvatar?apiKey=$adminKey&f=json&username=admin").bodyAsText(),
                    expectOk = false,
                )
                assertEquals(70, missingAvatar["error"]!!.jsonObject["code"]!!.jsonPrimitive.int)

                // getUsers: admin succeeds (JSON + XML), member gets error 50
                val users = parseSubsonicJson(
                    client.get("/rest/getUsers?apiKey=$adminKey&f=json").bodyAsText(),
                )["users"]!!.jsonObject["user"]!!.jsonArray
                assertEquals(
                    listOf("admin", "member"),
                    users.map { it.jsonObject["username"]!!.jsonPrimitive.content },
                )
                val usersXml = client.get("/rest/getUsers.view?apiKey=$adminKey").bodyAsText()
                assertTrue(usersXml.contains("<users>"))
                assertTrue(usersXml.contains("username=\"member\""))

                val memberUsersDenied = parseSubsonicJson(
                    client.get("/rest/getUsers?apiKey=$memberKey&f=json").bodyAsText(),
                    expectOk = false,
                )
                assertEquals(50, memberUsersDenied["error"]!!.jsonObject["code"]!!.jsonPrimitive.int)
            }
        }

    @Test
    fun `legacy compatibility endpoints return expected json and xml containers`() =
        withTempDataDir { tempDir ->
            val musicDir = seedTestLibrary(tempDir)
            testMiuskApplication(
                dataDir = tempDir.resolve("data"),
                overrides = mapOf("miusk.paths.musicDir" to musicDir.toAbsolutePath().toString()),
            ) {
                val client = jsonClient()
                val (adminAuth, adminKey) = registerWithApiKey(client, "admin", "AdminClient")
                scanDefaultLibrary(client, adminAuth.accessToken)

                val coltraneId = findArtistId(client, adminKey, "John Coltrane")
                val blueTrainAlbumId = parseSubsonicJson(
                    client.get("/rest/getArtist?apiKey=$adminKey&f=json&id=$coltraneId").bodyAsText(),
                )["artist"]!!.jsonObject["album"]!!.jsonArray.single().jsonObject["id"]!!.jsonPrimitive.content

                // getAlbumList (legacy Child format: isDir=true, title) vs getAlbumList2 (ID3 format: name)
                val albumList = parseSubsonicJson(
                    client.get("/rest/getAlbumList?apiKey=$adminKey&f=json&type=alphabeticalByName").bodyAsText(),
                )["albumList"]!!.jsonObject["album"]!!.jsonArray
                assertEquals(2, albumList.size)
                val legacyFirstAlbum = albumList.first { it.jsonObject["id"]!!.jsonPrimitive.content == blueTrainAlbumId }.jsonObject
                assertTrue(legacyFirstAlbum["isDir"]!!.jsonPrimitive.boolean)
                assertEquals("Blue Train", legacyFirstAlbum["title"]!!.jsonPrimitive.content)
                assertNull(legacyFirstAlbum["name"])
                val albumListXml = client.get("/rest/getAlbumList.view?apiKey=$adminKey&type=alphabeticalByName").bodyAsText()
                assertTrue(albumListXml.contains("<albumList>"))
                assertTrue(albumListXml.contains("isDir=\"true\""))
                assertTrue(albumListXml.contains("title=\"Blue Train\""))

                val albumList2First = parseSubsonicJson(
                    client.get("/rest/getAlbumList2?apiKey=$adminKey&f=json&type=alphabeticalByName").bodyAsText(),
                )["albumList2"]!!.jsonObject["album"]!!.jsonArray
                    .first { it.jsonObject["id"]!!.jsonPrimitive.content == blueTrainAlbumId }.jsonObject
                assertEquals("Blue Train", albumList2First["name"]!!.jsonPrimitive.content)
                assertNull(albumList2First["isDir"])

                // getStarred (legacy Child format) vs getStarred2 (ID3 format)
                parseSubsonicJson(
                    client.get("/rest/star?apiKey=$adminKey&f=json&albumId=$blueTrainAlbumId").bodyAsText(),
                )
                val starred = parseSubsonicJson(
                    client.get("/rest/getStarred?apiKey=$adminKey&f=json").bodyAsText(),
                )["starred"]!!.jsonObject["album"]!!.jsonArray.single().jsonObject
                assertEquals(blueTrainAlbumId, starred["id"]!!.jsonPrimitive.content)
                assertTrue(starred["isDir"]!!.jsonPrimitive.boolean)
                assertEquals("Blue Train", starred["title"]!!.jsonPrimitive.content)
                assertNull(starred["name"])
                val starredXml = client.get("/rest/getStarred.view?apiKey=$adminKey").bodyAsText()
                assertTrue(starredXml.contains("<starred>"))
                assertTrue(starredXml.contains("isDir=\"true\""))
                assertTrue(starredXml.contains("title=\"Blue Train\""))

                val starred2Album = parseSubsonicJson(
                    client.get("/rest/getStarred2?apiKey=$adminKey&f=json").bodyAsText(),
                )["starred2"]!!.jsonObject["album"]!!.jsonArray.single().jsonObject
                assertEquals("Blue Train", starred2Album["name"]!!.jsonPrimitive.content)
                assertNull(starred2Album["isDir"])

                // search2 (legacy Child format) vs search3 (ID3 format)
                val search2 = parseSubsonicJson(
                    client.get("/rest/search2?apiKey=$adminKey&f=json&query=Blue").bodyAsText(),
                )["searchResult2"]!!.jsonObject
                val search2Album = search2["album"]!!.jsonArray.single().jsonObject
                assertTrue(search2Album["isDir"]!!.jsonPrimitive.boolean)
                assertEquals("Blue Train", search2Album["title"]!!.jsonPrimitive.content)
                assertNull(search2Album["name"])
                val search2Xml = client.get("/rest/search2.view?apiKey=$adminKey&query=Blue").bodyAsText()
                assertTrue(search2Xml.contains("<searchResult2>"))
                assertTrue(search2Xml.contains("isDir=\"true\""))
                assertTrue(search2Xml.contains("title=\"Blue Train\""))

                val search3Album = parseSubsonicJson(
                    client.get("/rest/search3?apiKey=$adminKey&f=json&query=Blue").bodyAsText(),
                )["searchResult3"]!!.jsonObject["album"]!!.jsonArray.single().jsonObject
                assertEquals("Blue Train", search3Album["name"]!!.jsonPrimitive.content)
                assertNull(search3Album["isDir"])

                // getIndexes
                val indexes = parseSubsonicJson(
                    client.get("/rest/getIndexes?apiKey=$adminKey&f=json").bodyAsText(),
                )["indexes"]!!.jsonObject
                assertTrue(indexes["lastModified"]!!.jsonPrimitive.long > 0L)
                assertNotNull(indexes["ignoredArticles"])
                assertEquals(2, indexes["index"]!!.jsonArray.size)
                val indexesXml = client.get("/rest/getIndexes.view?apiKey=$adminKey").bodyAsText()
                assertTrue(indexesXml.contains("<indexes lastModified=\""))

                // getMusicDirectory: artist -> albums (isDir=true), album -> songs (isDir=false), unknown -> 70
                val artistDir = parseSubsonicJson(
                    client.get("/rest/getMusicDirectory?apiKey=$adminKey&f=json&id=$coltraneId").bodyAsText(),
                )["directory"]!!.jsonObject
                assertEquals("John Coltrane", artistDir["name"]!!.jsonPrimitive.content)
                val dirAlbum = artistDir["child"]!!.jsonArray.single().jsonObject
                assertTrue(dirAlbum["isDir"]!!.jsonPrimitive.boolean)
                assertEquals(blueTrainAlbumId, dirAlbum["id"]!!.jsonPrimitive.content)

                val albumDir = parseSubsonicJson(
                    client.get("/rest/getMusicDirectory?apiKey=$adminKey&f=json&id=$blueTrainAlbumId").bodyAsText(),
                )["directory"]!!.jsonObject
                assertEquals("Blue Train", albumDir["name"]!!.jsonPrimitive.content)
                assertEquals(2, albumDir["child"]!!.jsonArray.size)
                assertFalse(albumDir["child"]!!.jsonArray[0].jsonObject["isDir"]!!.jsonPrimitive.boolean)

                val albumDirXml = client.get("/rest/getMusicDirectory.view?apiKey=$adminKey&id=$blueTrainAlbumId")
                    .bodyAsText()
                assertTrue(albumDirXml.contains("<directory "))
                assertTrue(albumDirXml.contains("<child "))

                val unknownDir = parseSubsonicJson(
                    client.get("/rest/getMusicDirectory?apiKey=$adminKey&f=json&id=unknown").bodyAsText(),
                    expectOk = false,
                )
                assertEquals(70, unknownDir["error"]!!.jsonObject["code"]!!.jsonPrimitive.int)

                // getInternetRadioStations
                val radios = parseSubsonicJson(
                    client.get("/rest/getInternetRadioStations?apiKey=$adminKey&f=json").bodyAsText(),
                )["internetRadioStations"]!!.jsonObject["internetRadioStation"]!!.jsonArray
                assertTrue(radios.isEmpty())
                val radiosXml = client.get("/rest/getInternetRadioStations.view?apiKey=$adminKey").bodyAsText()
                assertTrue(radiosXml.contains("<internetRadioStations/>"))
            }
        }

    private fun seedTestLibrary(tempDir: Path): Path {
        val musicDir = Files.createDirectories(tempDir.resolve("music"))
        val jazzDir = Files.createDirectories(musicDir.resolve("Jazz"))
        Files.write(jazzDir.resolve("01_blue.wav"), buildTestWav("Blue Train", "John Coltrane", "Blue Train", "1957", "Jazz"))
        Files.write(jazzDir.resolve("02_lazy.wav"), buildTestWav("Lazy Bird", "John Coltrane", "Blue Train", "1957", "Jazz"))
        Files.write(jazzDir.resolve("cover.png"), buildTestPng(64, 64))
        Files.writeString(
            jazzDir.resolve("01_blue.lrc"),
            """
            [ti:Blue Train]
            [ar:John Coltrane]
            [offset:500]
            [00:01.00][00:05.50]First and chorus
            [00:03.25]Second line
            """.trimIndent(),
            Charsets.UTF_8,
        )

        val popDir = Files.createDirectories(musicDir.resolve("Pop"))
        Files.write(popDir.resolve("01_dawn.wav"), buildTestWav("Dawn", "Alice Keys", "Sunrise", "2022", "Pop"))
        return musicDir
    }

    private suspend fun registerWithApiKey(
        client: HttpClient,
        username: String,
        keyName: String,
    ): Pair<AuthResponse, String> {
        val auth = client.post("/api/v1/auth/register") {
            contentType(ContentType.Application.Json)
            setBody(RegisterRequest(username, "StrongPass123!"))
        }.body<AuthResponse>()
        val apiKey = client.post("/api/v1/auth/api-keys") {
            bearerAuth(auth.accessToken)
            contentType(ContentType.Application.Json)
            setBody(CreateApiKeyRequest(name = keyName))
        }.body<CreatedApiKeyResponse>().rawKey
        return auth to apiKey
    }

    private suspend fun scanDefaultLibrary(client: HttpClient, token: String): String {
        val libId = client.get("/api/v1/libraries") {
            bearerAuth(token)
        }.body<LibraryListResponse>().libraries.single().id
        val job = client.post("/api/v1/libraries/$libId/scan") {
            bearerAuth(token)
            contentType(ContentType.Application.Json)
            setBody(TriggerScanRequest())
        }.body<ScanJobResponse>()

        var current = job
        val deadline = System.currentTimeMillis() + 60_000L
        while (System.currentTimeMillis() < deadline &&
            (current.status == ScanStatus.QUEUED || current.status == ScanStatus.RUNNING)
        ) {
            delay(25)
            current = client.get("/api/v1/libraries/scans/${job.id}") {
                bearerAuth(token)
            }.body<ScanJobDetailResponse>().job
        }
        assertEquals(ScanStatus.COMPLETED, current.status)
        return libId
    }

    private suspend fun findArtistId(client: HttpClient, apiKey: String, name: String): String =
        parseSubsonicJson(
            client.get("/rest/getArtists?apiKey=$apiKey&f=json").bodyAsText(),
        )["artists"]!!.jsonObject["index"]!!.jsonArray
            .flatMap { it.jsonObject["artist"]!!.jsonArray }
            .first { it.jsonObject["name"]!!.jsonPrimitive.content == name }
            .jsonObject["id"]!!.jsonPrimitive.content

    private fun parseSubsonicJson(raw: String, expectOk: Boolean = true) =
        Json.parseToJsonElement(raw).jsonObject["subsonic-response"]!!.jsonObject.also { env ->
            assertEquals(if (expectOk) "ok" else "failed", env["status"]!!.jsonPrimitive.content)
            assertEquals(true, env["openSubsonic"]!!.jsonPrimitive.boolean)
        }

    private fun buildTestPng(width: Int, height: Int): ByteArray {
        val img = BufferedImage(width, height, BufferedImage.TYPE_INT_RGB)
        val g = img.createGraphics()
        try {
            g.color = Color(92, 107, 192)
            g.fillRect(0, 0, width, height)
        } finally {
            g.dispose()
        }
        return ByteArrayOutputStream().also { out ->
            assertTrue(ImageIO.write(img, "png", out))
        }.toByteArray()
    }

    private fun buildTestWav(
        title: String,
        artist: String,
        album: String,
        year: String,
        genre: String,
    ): ByteArray {
        fun chunk(id: String, payload: ByteArray): ByteArray {
            val pad = payload.size and 1
            val buf = ByteBuffer.allocate(8 + payload.size + pad).order(ByteOrder.LITTLE_ENDIAN)
            buf.put(id.toByteArray(Charsets.US_ASCII))
            buf.putInt(payload.size)
            buf.put(payload)
            if (pad == 1) buf.put(0)
            return buf.array()
        }

        val fmt = ByteBuffer.allocate(16).order(ByteOrder.LITTLE_ENDIAN).apply {
            putShort(1)
            putShort(2)
            putInt(44100)
            putInt(44100 * 4)
            putShort(4)
            putShort(16)
        }.array()

        val pcmData = ByteArray(400)
        val infoOut = ByteArrayOutputStream().apply {
            write("INFO".toByteArray(Charsets.US_ASCII))
            write(chunk("INAM", title.toByteArray(Charsets.UTF_8)))
            write(chunk("IART", artist.toByteArray(Charsets.UTF_8)))
            write(chunk("IPRD", album.toByteArray(Charsets.UTF_8)))
            write(chunk("ICRD", year.toByteArray(Charsets.UTF_8)))
            write(chunk("IGNR", genre.toByteArray(Charsets.UTF_8)))
        }.toByteArray()

        val body = ByteArrayOutputStream().apply {
            write("WAVE".toByteArray(Charsets.US_ASCII))
            write(chunk("fmt ", fmt))
            write(chunk("data", pcmData))
            write(chunk("LIST", infoOut))
        }.toByteArray()

        return chunk("RIFF", body)
    }
}
