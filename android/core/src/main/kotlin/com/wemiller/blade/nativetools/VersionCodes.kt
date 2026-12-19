package com.wemiller.blade.nativetools

/**
 * The versionCode of each release file: `base * 10 + offset`. Every file needs its own code so an index that tracks versions by code
 * (F-Droid) never sees two files with the same one. A higher base always gives a higher code for every file, and arm64 wins when
 * several files fit a device. The Gradle build uses the same offsets (a test checks that).
 */
object VersionCodes {
    val OFFSETS: Map<String, Int> = mapOf("armeabi-v7a" to 1, "x86" to 2, "x86_64" to 3, "arm64-v8a" to 4)

    /** [abi] is null for the universal file (CI only). */
    fun code(base: Int, abi: String?): Int {
        require(base in 1..200_000_000) { "base version code out of range" }
        return base * 10 + (if (abi == null) 0 else OFFSETS[abi] ?: throw IllegalArgumentException("unknown ABI $abi"))
    }
}
