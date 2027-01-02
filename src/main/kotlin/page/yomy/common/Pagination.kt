package page.yomy.common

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

internal fun Parameters.optionalInt(name: String): Int? {
    val raw = this[name]?.takeUnless { it.isBlank() } ?: return null
    return raw.toIntOrNull() ?: throw ValidationException("$name must be an integer")
}

internal fun Parameters.optionalPositiveInt(name: String, default: Int): Int {
    val raw = this[name]?.takeUnless { it.isBlank() } ?: return default
    return raw.toIntOrNull()?.takeIf { it > 0 }
        ?: throw ValidationException("$name must be a positive integer")
}

internal fun Parameters.optionalBoolean(name: String, default: Boolean): Boolean {
    val raw = this[name]?.takeUnless { it.isBlank() } ?: return default
    return raw.toBooleanStrictOrNull() ?: throw ValidationException("$name must be a boolean")
}
