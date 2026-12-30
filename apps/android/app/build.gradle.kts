plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

val releaseKeystorePath = System.getenv("KEYSTORE_FILE")?.trim().orEmpty()
val releaseKeystorePassword = System.getenv("KEYSTORE_PASSWORD").orEmpty()
val releaseKeyAlias = System.getenv("KEY_ALIAS")?.trim().orEmpty()
val releaseKeyPassword = System.getenv("KEY_PASSWORD").orEmpty()

val hasReleaseSigning =
    releaseKeystorePath.isNotEmpty() &&
        releaseKeystorePassword.isNotEmpty() &&
        releaseKeyAlias.isNotEmpty() &&
        releaseKeyPassword.isNotEmpty()

val allowUnsignedRelease =
    System.getenv("ANDROID_UNSIGNED_RELEASE")?.trim() == "true"

val releaseTaskRequested = gradle.startParameter.taskNames.any { taskName ->
    taskName.contains("Release", ignoreCase = true)
}

if (releaseTaskRequested) {
    if (!hasReleaseSigning && !allowUnsignedRelease) {
        throw GradleException(
            "Release build requires KEYSTORE_FILE, KEYSTORE_PASSWORD, KEY_ALIAS, and KEY_PASSWORD (or ANDROID_UNSIGNED_RELEASE=true for the isolated unsigned build job); debug signing fallback is forbidden."
        )
    }
    if (hasReleaseSigning && !file(releaseKeystorePath).isFile) {
        throw GradleException("Release keystore file does not exist: $releaseKeystorePath")
    }
}

gradle.taskGraph.whenReady {
    val executingReleasePackaging = allTasks.any { task ->
        task.name.contains("Release", ignoreCase = true) &&
            (task.name.startsWith("package") ||
                task.name.startsWith("bundle") ||
                task.name.startsWith("sign"))
    }
    if (executingReleasePackaging) {
        if (!allowUnsignedRelease && (!hasReleaseSigning || !file(releaseKeystorePath).isFile)) {
            throw GradleException(
                "Release packaging task requires a valid release keystore (or ANDROID_UNSIGNED_RELEASE=true); debug signing fallback is forbidden."
            )
        }
        if (hasReleaseSigning && !file(releaseKeystorePath).isFile) {
            throw GradleException("Release keystore file does not exist: $releaseKeystorePath")
        }
    }
}

val resolvedVersionCode =
    (project.findProperty("versionCode") as String?)?.toIntOrNull() ?: 1
val resolvedVersionName =
    (project.findProperty("versionName") as String?)?.takeIf { it.isNotBlank() } ?: "1.0.0"

android {
    namespace = "com.xpelevator.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.xpelevator.app"
        minSdk = 26
        targetSdk = 35
        versionCode = resolvedVersionCode
        versionName = resolvedVersionName

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    signingConfigs {
        if (hasReleaseSigning) {
            create("release") {
                storeFile = file(releaseKeystorePath)
                storePassword = releaseKeystorePassword
                keyAlias = releaseKeyAlias
                keyPassword = releaseKeyPassword
            }
        }
    }

    buildTypes {
        release {
            if (hasReleaseSigning) {
                signingConfig = signingConfigs.getByName("release")
            }
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        compose = true
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.16.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.9.0")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.9.0")
    implementation("androidx.activity:activity-compose:1.10.1")

    implementation(platform("androidx.compose:compose-bom:2025.05.00"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")

    debugImplementation("androidx.compose.ui:ui-tooling")
}
