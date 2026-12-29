package com.youmy.common

import io.ktor.http.Parameters

internal fun Parameters.pageLimit(default: Int): Int {
    val raw = this["limit"] ?: return default
    return raw.trim().toIntOrNull()?.takeIf { it > 0 }
        ?: throw ValidationException("limit must be a positive integer")
}

internal fun Parameters.pageOffset(name: String = "offset"): Long {
    val raw = this[name] ?: return 0L
    return raw.trim().toLongOrNull()?.takeIf { it >= 0 }
        ?: throw ValidationException("$name must be a non-negative integer")
}
