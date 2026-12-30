import com.android.build.api.variant.FilterConfiguration
import java.util.Base64
import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

// The offline site: built by `npm run build:web:android` (repo root) into android/build/assets/web.
val webAssets = layout.projectDirectory.dir("../build/assets")
val checkWeb = tasks.register("checkWebBundle") {
    val index = webAssets.file("web/index.html").asFile
    doLast { if (!index.exists()) throw GradleException("android/build/assets/web is missing. Run 'npm run build:web:android' in the repo root first.") }
}
tasks.matching { it.name == "preBuild" }.configureEach { dependsOn(checkWeb) }

// The two settings a release cannot do without: where Buy goes, and the public keys that check licence keys. Both are public (they are in
// every APK) and live in android/release.properties; -PbladeBuyUrl= and -PbladeLicenceKeys= override them. `checkReleaseSettings` runs before
// every release build and stops it when one is missing or malformed, so an app that cannot sell or cannot unlock is never built.
val releaseSettings = Properties().apply { rootProject.file("release.properties").takeIf { it.exists() }?.inputStream()?.use { load(it) } }
fun releaseSetting(name: String): String = ((project.findProperty(name) as String?) ?: releaseSettings.getProperty(name) ?: "").trim()
val releaseBuyUrl = releaseSetting("bladeBuyUrl")
val releaseLicenceKeys = releaseSetting("bladeLicenceKeys")
val releaseLicensingUrl = (project.findProperty("bladeLicensingUrl") as String?) ?: "https://licensed.wemiller.com"
// Debug builds trust these two, whose private halves are in the tests and on the licensing service's test host. A release never may.
val testLicenceKeys = listOf("dVxMuSVsp83ErP3Gz-7ahJAX5bn5UU6ZGRvWfgsNQnY", "TGxAhmjlQ5D795-w0d1RqMVeQQ-PywzZf3SWma90D-k")
val checkReleaseSettings = tasks.register("checkReleaseSettings") {
    val buy = releaseBuyUrl; val keys = releaseLicenceKeys; val service = releaseLicensingUrl; val testKeys = testLicenceKeys
    val version = releaseSetting("bladeVersionCode")
    doLast {
        val problems = buildList {
            fun https(name: String, v: String) {
                val u = runCatching { uri(v) }.getOrNull()
                if (v.isEmpty()) add("$name is missing") else if (u?.scheme != "https" || u.host.isNullOrEmpty() || '"' in v) add("$name must be an https address, not '$v'")
            }
            https("bladeBuyUrl", buy)
            https("bladeLicensingUrl", service)
            if ("licensed-test" in service) add("bladeLicensingUrl points at the test service")
            if ((version.toIntOrNull() ?: 0) <= 1101) add("bladeVersionCode must be a number above 1101, the last published one")
            val list = keys.split(',').map { it.trim() }.filter { it.isNotEmpty() }
            if (list.isEmpty()) add("bladeLicenceKeys is missing")
            for (k in list) {
                if (runCatching { Base64.getUrlDecoder().decode(k).size }.getOrNull() != 32 || '=' in k) add("bladeLicenceKeys holds something that is not an Ed25519 public key")
                if (k in testKeys) add("bladeLicenceKeys holds a test key: anyone could make licence keys for this build")
            }
        }
        if (problems.isNotEmpty()) throw GradleException("This release cannot be built: ${problems.joinToString("; ")}. See android/release.properties.")
        println("Release settings are complete: buy page and ${keys.split(',').size} public licence key(s).")
    }
}
tasks.matching { it.name == "preDirectReleaseBuild" }.configureEach { dependsOn(checkReleaseSettings) }

android {
    namespace = "com.wemiller.blade"
    compileSdk { version = release(37) { minorApiLevel = 1 } }

    defaultConfig {
        applicationId = "com.wemiller.blade"   // flavours add their own suffix
        minSdk = 26
        targetSdk = 37
        versionCode = releaseSetting("bladeVersionCode").toIntOrNull() ?: 1
        versionName = releaseSetting("bladeVersionName").ifEmpty { "1.0.0" }
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    // `direct` is the licence-key build, the only place an Android purchase happens (owner: no Google Play Billing anywhere).
    flavorDimensions += "channel"
    productFlavors {
        create("direct") {
            dimension = "channel"
            applicationIdSuffix = ".direct"
            // Public keys only, unpadded base64url, comma separated. Release builds take them from release.properties (see `release`
            // below); the private half never touches this repo. Debug builds also trust the test key from core's test fixtures so QA can mint keys.
            val keys = (project.findProperty("bladeLicenceKeys") as String?) ?: ""
            buildConfigField("String", "LICENCE_KEYS", "\"$keys\"")
            // Where Buy sends the person. Debug builds have none unless it is passed, so a test never opens the live page.
            val buy = (project.findProperty("bladeBuyUrl") as String?) ?: ""
            buildConfigField("String", "BUY_URL", "\"$buy\"")
        }
    }
    sourceSets["main"].assets.directories.add(webAssets.asFile.path)
    buildFeatures { compose = true; buildConfig = true }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    // Typos: its dictionary flags product words (BLD1) in translated strings.
    lint { warningsAsErrors = true; abortOnError = true; disable += "Typos" }
    androidResources { localeFilters += listOf("en", "de", "es", "fr", "it", "ja", "ko", "pt-rBR", "b+zh+Hans") }
    // The native libraries (ONNX Runtime, Tesseract) are stored compressed in the APK and unpacked at install, which keeps each download small.
    packaging { resources.excludes += "/META-INF/{AL2.0,LGPL2.1}"; jniLibs { useLegacyPackaging = true } }
    // Release builds make one APK per CPU family (the person picks the one for their phone; see docs/ANDROID-DOWNLOAD.md). Debug builds stay
    // universal because CI, the emulators and the tests install a single file. -PbladeUniversal=true adds a universal release too (CI only, not for people).
    splits {
        abi {
            isEnable = gradle.startParameter.taskNames.any { it.contains("Release", ignoreCase = true) }
            reset()
            include("arm64-v8a", "armeabi-v7a", "x86_64", "x86")
            isUniversalApk = project.findProperty("bladeUniversal") == "true"
        }
    }
    buildTypes {
        debug {
            // QA only: lets the Hank-guest emulator tests mint licence keys with the test signing key.
            // Debug builds also trust the licensing service's TEST signing key and talk to its test host, never the live one.
            buildConfigField("String", "DEBUG_LICENCE_KEY", "\"${testLicenceKeys.joinToString(",")}\"")
            buildConfigField("String", "LICENSING_URL", "\"https://licensed-test.wemiller.com\"")
        }
        release {
            buildConfigField("String", "DEBUG_LICENCE_KEY", "\"\"")
            buildConfigField("String", "LICENCE_KEYS", "\"$releaseLicenceKeys\"")
            buildConfigField("String", "BUY_URL", "\"$releaseBuyUrl\"")
            // The licensing service this build refreshes against.
            buildConfigField("String", "LICENSING_URL", "\"$releaseLicensingUrl\"")
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }
}

kotlin { compilerOptions { allWarningsAsErrors.set(true) } }

dependencies {
    implementation(project(":core"))
    implementation("org.bouncycastle:bcprov-jdk18on:1.87")
    implementation(platform("androidx.compose:compose-bom:2026.12.00"))
    implementation("androidx.core:core-ktx:1.20.0")
    implementation("androidx.activity:activity-compose:1.13.1")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.11.1")
    implementation("androidx.webkit:webkit:1.18.0")
    implementation("androidx.exifinterface:exifinterface:1.4.2")
    // Hardware-accelerated media conversion (MediaCodec) for Batch Convert. Apache 2.0, no Play services, nothing leaves the device.
    implementation("androidx.media3:media3-transformer:1.11.2")
    implementation("androidx.media3:media3-effect:1.11.2")
    implementation("androidx.media3:media3-common:1.11.2")
    // On-device text recognition (Tesseract, Apache 2.0). Language data is fetched by scripts/fetch-tessdata.sh, pinned and checksummed.
    implementation("cz.adaptech.tesseract4android:tesseract4android:4.9.0")
    // On-device background removal: ONNX Runtime (MIT) runs the U²-Net model fetched by scripts/fetch-models.sh (Apache 2.0).
    implementation("com.microsoft.onnxruntime:onnxruntime-android:1.32.0")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.material3:material3")
    androidTestImplementation("androidx.test.ext:junit:1.3.0")
    androidTestImplementation("org.bouncycastle:bcprov-jdk18on:1.87")
    androidTestImplementation("androidx.test.uiautomator:uiautomator:2.4.1")
    androidTestImplementation("androidx.test:runner:1.7.0")
}

val fetchTessdata = tasks.register<Exec>("fetchTessdata") {
    commandLine("bash", "${rootDir}/scripts/fetch-tessdata.sh")
}
val fetchModels = tasks.register<Exec>("fetchModels") {
    commandLine("bash", "${rootDir}/scripts/fetch-models.sh")
}
tasks.named("preBuild") { dependsOn(fetchTessdata, fetchModels) }

// Every file gets its own versionCode, so an index that tracks versions by code (F-Droid) never sees two files with the same one:
//   code = base * 10 + offset, offsets: universal 0, armeabi-v7a 1, x86 2, x86_64 3, arm64-v8a 4.
// A higher base always gives a higher code for every file, and arm64 wins when several files fit a device. Keep in step with
// VersionCodes in android/core (a unit test fails if these offsets drift).
val abiOffsets = mapOf("armeabi-v7a" to 1, "x86" to 2, "x86_64" to 3, "arm64-v8a" to 4)
androidComponents {
    onVariants { variant ->
        val base = releaseSetting("bladeVersionCode").toIntOrNull() ?: 1
        variant.outputs.forEach { output ->
            val abi = output.filters.firstOrNull { it.filterType == FilterConfiguration.FilterType.ABI }?.identifier
            output.versionCode.set(base * 10 + (abiOffsets[abi] ?: 0))
        }
    }
}
