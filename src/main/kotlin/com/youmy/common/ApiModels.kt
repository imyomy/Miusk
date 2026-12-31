package com.youmy.common

import kotlinx.serialization.Serializable

@Serializable
data class ApiErrorResponse(
    val code: String,
    val message: String,
    val requestId: String? = null,
)

@Serializable
data class HealthResponse(
    val status: String,
    val service: String,
    val version: String,
)

@Serializable
data class NativeApiInfo(
    val supportedMajorVersions: List<Int>,
)

@Serializable
data class ServerInfoResponse(
    val service: String,
    val nativeApi: NativeApiInfo,
)
