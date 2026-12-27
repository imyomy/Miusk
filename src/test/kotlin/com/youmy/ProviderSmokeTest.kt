package com.youmy

import com.youmy.library.scraping.*
import kotlinx.coroutines.runBlocking
import com.youmy.common.ApiException
import com.youmy.common.ValidationException
import com.youmy.library.metadata.checkedCover
import java.nio.file.Files
import java.nio.file.Path
import kotlin.test.*

internal val fixtureCatalog = requireNotNull(ProviderSmokeTest::class.java.getResource("/fixture-catalog.json")).readText()

class ProviderSmokeTest {
    @Test fun catalogLinks() {
        assertEquals("raw.githubusercontent.com", catalogHost("https://raw.githubusercontent.com/sample/repo/main/catalog.json"))
        assertEquals("sample.github.io", catalogHost("https://sample.github.io/repo/catalog.json"))
        for (url in listOf("file:///catalog.json", "local://../catalog.json", "https://127.0.0.1/catalog.json",
            "http://sample.github.io/catalog.json", "https://sample.github.io:9000/catalog.json",
            "https://sample.github.io@localhost/catalog.json", "https://sample.github.io.example.com/catalog.json",
            "https://sample.github.io/catalog.json?x=1", "https://sample.github.io/payload.js")) {
            assertFailsWith<IllegalArgumentException>(url) { catalogHost(url) }
        }
    }

    @Test fun verifyAndRun() = runBlocking {
        val source = decodeCatalog(fixtureCatalog.encodeToByteArray(), false).plugins.first().provider()
        assertEquals("1", source.search(Query("hello", 1, 10)).single().id)
        assertFailsWith<ApiException> { source.cover("http://127.0.0.1/x") }
        val altered = fixtureCatalog.replace("first", "other")
        assertFailsWith<ValidationException> { decodeCatalog(altered.encodeToByteArray(), false) }
        val unsigned = fixtureCatalog.substringBefore(",\"signature\"") + "}"
        assertFailsWith<ValidationException> { decodeCatalog(unsigned.encodeToByteArray(), false) }
        assertEquals(2, decodeCatalog(unsigned.encodeToByteArray(), true).plugins.size)
    }

    @Test fun live() = runBlocking {
        val file = System.getenv("MIUSK_TEST_CATALOG")
        org.junit.Assume.assumeTrue(!file.isNullOrBlank())
        for (bundle in decodeCatalog(Files.readAllBytes(Path.of(file)), false).plugins) {
            val source = bundle.provider()
            val songs = source.search(Query("海阔天空 Beyond", 1, 10))
            assertTrue(songs.distinctBy { it.id }.size > 1)
            val first = songs.first()
            val detail = source.resolve(first)
            assertTrue(source.lyrics(first).orEmpty().contains("["))
            checkedCover(source.cover((detail.coverUrl ?: first.coverUrl)!!))
        }
    }
}
