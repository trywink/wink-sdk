plugins {
    id("com.android.application")
}

android {
    namespace = "dev.trywink.example"
    compileSdk {
        version = release(36) {
            minorApiLevel = 1
        }
    }
    buildToolsVersion = "36.1.0"
    defaultConfig {
        applicationId = "dev.trywink.example"
        minSdk = 28
        targetSdk = 36
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        versionCode = 1
        versionName = "1.0"
    }
}

val loopback = providers.gradleProperty("winkLoopback").orNull == "true"
if (loopback) {
    android.sourceSets.getByName("debug").manifest.srcFile("src/lab/AndroidManifest.xml")
    android.sourceSets.getByName("debug").res.directories.add("src/lab/res")
    android.sourceSets.getByName("debug").kotlin.directories.add("src/lab/java")
    android.sourceSets.getByName("androidTest").kotlin.directories.add("src/labTest/java")
    val port = providers.gradleProperty("winkLoopbackPort").orNull?.toInt() ?: 0
    require(port in 0..65535)
    android.buildFeatures.buildConfig = true
    android.buildTypes.getByName("debug").buildConfigField("int", "WINK_LOOPBACK_PORT", port.toString())
}

dependencies {
    if (loopback) debugImplementation(project(":wink"))
    else debugImplementation("dev.trywink:wink:0.1.0")
    androidTestImplementation("androidx.test:runner:1.7.0")
    androidTestImplementation("androidx.test.ext:junit:1.3.0")
}
