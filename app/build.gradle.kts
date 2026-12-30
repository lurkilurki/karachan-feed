plugins { id("com.android.application") }

val releaseStorePath = providers.gradleProperty("RELEASE_STORE_FILE")
    .orElse(providers.environmentVariable("RELEASE_STORE_FILE")).orNull
val hasReleaseKey = !releaseStorePath.isNullOrBlank()
val allowDebugSignedRelease = providers.gradleProperty("allowDebugSignedRelease")
    .map { it.equals("true", ignoreCase = true) }
    .getOrElse(false)

android {
    namespace = "org.karafeed"
    compileSdk = 36
    defaultConfig {
        applicationId = "org.karafeed"
        minSdk = 29
        targetSdk = 36
        versionCode = 47
        versionName = "2.36"
    }
    signingConfigs {
        if (hasReleaseKey) {
            create("release") {
                storeFile = file(releaseStorePath!!)
                storePassword = providers.gradleProperty("RELEASE_STORE_PASSWORD")
                    .orElse(providers.environmentVariable("RELEASE_STORE_PASSWORD")).orNull
                keyAlias = providers.gradleProperty("RELEASE_KEY_ALIAS")
                    .orElse(providers.environmentVariable("RELEASE_KEY_ALIAS")).orNull
                keyPassword = providers.gradleProperty("RELEASE_KEY_PASSWORD")
                    .orElse(providers.environmentVariable("RELEASE_KEY_PASSWORD")).orNull
                enableV2Signing = true
                enableV3Signing = true
            }
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = when {
                hasReleaseKey -> signingConfigs.getByName("release")
                allowDebugSignedRelease -> signingConfigs.getByName("debug")
                else -> null
            }
        }
    }
}

val releasePackagingTasks = setOf(
    "assembleRelease",
    "packageRelease",
    "bundleRelease",
    "packageReleaseBundle",
    "signReleaseBundle",
)

tasks.matching { it.name in releasePackagingTasks }.configureEach {
    val configuredReleaseKey = hasReleaseKey
    val allowDebugOptIn = allowDebugSignedRelease
    doFirst {
        if (!configuredReleaseKey && !allowDebugOptIn) {
            throw GradleException(
                "Release build requires RELEASE_STORE_FILE (and signing credentials). " +
                    "Refusing to sign a release build with the debug key. " +
                    "For local or CI verification without a release key, pass -PallowDebugSignedRelease=true.",
            )
        }
    }
    // Lint baseline: existing warnings are recorded in app/lint-baseline.xml so only new issues are reported.
    lint {
        baseline = file("lint-baseline.xml")
    }
}

dependencies {
    implementation("androidx.webkit:webkit:1.18.0")
    testImplementation("junit:junit:4.13.2")
}
