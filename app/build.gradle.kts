plugins { id("com.android.application") }

android {
    namespace = "org.karafeed"
    compileSdk = 36
    defaultConfig {
        applicationId = "org.karafeed"
        minSdk = 29
        targetSdk = 36
        versionCode = 44
        versionName = "2.33"
    }
    signingConfigs {
        val storePath = providers.gradleProperty("RELEASE_STORE_FILE")
            .orElse(providers.environmentVariable("RELEASE_STORE_FILE")).orNull
        if (!storePath.isNullOrBlank()) {
            create("release") {
                storeFile = file(storePath)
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
            // Uses RELEASE_STORE_FILE signing config when provided; falls back to debug key for local sideload builds.
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
        }
    }
}

dependencies {
    implementation("androidx.webkit:webkit:1.18.0")
    testImplementation("junit:junit:4.13.2")
}
