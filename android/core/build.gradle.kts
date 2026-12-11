// Pure JVM module: licence verification, revocations, the offline site's path resolver and the bridge protocol.
// No Android types, so all of it is unit tested on the JVM (no emulator).
plugins { id("org.jetbrains.kotlin.jvm") }

kotlin {
    jvmToolchain(17)
    compilerOptions { allWarningsAsErrors.set(true) }
}

dependencies {
    // Ed25519 on every API level: java.security Ed25519 exists only on Android 13+, and minSdk is 26.
    implementation("org.bouncycastle:bcprov-jdk18on:1.87")
    // Android supplies org.json at runtime; the JVM tests need the real thing.
    compileOnly("org.json:json:20250517")
    testImplementation("org.json:json:20250517")
    testImplementation(kotlin("test-junit"))
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.10.2")
    testImplementation("junit:junit:4.13.2")
}
