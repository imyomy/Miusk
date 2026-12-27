package com.youmy

import com.youmy.library.scraping.*
import kotlinx.coroutines.runBlocking
import com.youmy.library.metadata.number
import com.youmy.library.metadata.text
import com.youmy.common.ApiException
import com.youmy.library.metadata.checkedCover
import kotlin.test.*

class ProviderSmokeTest {
    @Test fun offlineBundles() = runBlocking {
        val providers = bundledProviders { _, url, body, _, _ ->
            when {
                "client_search_cp" in url -> {
                    assertTrue("p=2" in url)
                    """{"code":0,"data":{"song":{"list":[{"title":"Song","id":42,"mid":"a","album":{"mid":"x"},"interval":180,"index_cd":0,"grp":[{"title":"Live","id":43}]}]}}}"""
                }
                "GetPlayLyricInfo" in body -> """{"code":0,"lyric":{"code":0,"data":{"lyric":"YWJj","crypt":0}}}"""
                "musicu.fcg" in url -> """{"code":0,"song":{"data":{"info":{"genre":{"content":[{"value":"Pop"}]}}}}}"""
                "cloudsearch" in url -> {
                    assertTrue("offset=10" in body)
                    """{"code":200,"result":{"songs":[{"name":"Song","id":42,"dt":180000,"cd":"01"}]}}"""
                }
                "song/detail" in url -> """{"code":200,"songs":[{"name":"Song","id":42,"al":{"id":5}}]}"""
                "album/5" in url -> """{"code":200,"album":{"id":5,"artists":[{"name":"Singer"}]}}"""
                "lyric/v1" in url -> """{"code":200,"lrc":{"lyric":"abc"}}"""
                else -> error("Unexpected request")
            }
        }
        assertEquals(setOf("qq", "netease"), providers.map { it.manifest.id }.toSet())
        for (provider in providers) {
            val options = provider.search(Query("hello", 2, 10))
            val first = options.first()
            assertEquals("Song", first.tags.text("title"))
            assertEquals(180000L, first.durationMs)
            assertEquals(1, first.tags.number("discNumber"))
            val details = provider.resolve(first)
            if (provider.manifest.id == "qq") {
                assertEquals("Live", options.last().tags.text("title"))
                assertTrue("genres" in details.tags)
            } else assertTrue("albumArtists" in details.tags)
            assertEquals("abc", provider.lyrics(first))
            assertFailsWith<ApiException> { provider.cover("http://127.0.0.1/x") }
        }
    }

    @Test fun live() = runBlocking {
        // Opt in explicitly. Default CI only runs deterministic fixtures.
        org.junit.Assume.assumeTrue(System.getenv("MIUSK_TEST_PROVIDERS") == "1")
        for (source in bundledProviders()) {
            val songs = source.search(Query("海阔天空 Beyond", 1, 10))
            assertTrue(songs.distinctBy { it.id }.size > 1)
            val first = songs.first()
            val detail = source.resolve(first)
            assertTrue(source.lyrics(first).orEmpty().contains("["))
            checkedCover(source.cover((detail.coverUrl ?: first.coverUrl)!!))
        }
    }
}
