plugins {
    id("com.android.library")
    `maven-publish`
}

android {
    namespace = "dev.trywink"
    compileSdk {
        version = release(36) {
            minorApiLevel = 1
        }
    }
    buildToolsVersion = "36.1.0"
    defaultConfig {
        minSdk = 28
        aarMetadata { minCompileSdk = 36 }
    }
    publishing { singleVariant("debug") }
}

androidComponents {
    beforeVariants(selector().withBuildType("release")) { it.enable = false }
}

android.sourceSets.getByName("debug").kotlin.directories.add("src/client/java")
dependencies {
    testImplementation("junit:junit:4.13.2")
    debugImplementation("dev.trywink:wink-transfer-android:0.1.6@aar")
    debugImplementation("org.bouncycastle:bcprov-jdk18on:1.81")
    debugImplementation("com.google.code.gson:gson:2.11.0") { isTransitive = false }
}

// Build the same native panel as the preview, with the development initializer instead.
val sharedUi by tasks.registering(Sync::class) {
    into(layout.buildDirectory.dir("generated/winkUi"))
    from("../wink/src/main/java") { exclude("dev/trywink/WinkInitProvider.kt") }
}
android.sourceSets.getByName("main").kotlin.directories.add("build/generated/winkUi")
android.sourceSets.getByName("main").res.srcDir("../wink/src/main/res")
tasks.named("preBuild").configure { dependsOn(sharedUi) }

val nativeAssets by tasks.registering(Sync::class) {
    into(layout.buildDirectory.dir("generated/winkAssets/dev.trywink"))
    from("../../LICENSE.md")
    val iosFonts = rootProject.file("../../ios/Sources/Wink/Fonts")
    val originalFonts = rootProject.file("../../Sources/Wink/Fonts")
    from(if (iosFonts.isDirectory) iosFonts else originalFonts) {
        include("Inter-Regular.ttf", "Inter-SemiBold.ttf", "SpaceGrotesk-Bold.ttf", "LICENSE-*.txt")
    }
}
android.sourceSets.getByName("main").assets.srcDir(layout.buildDirectory.dir("generated/winkAssets").get().asFile)
tasks.named("preBuild").configure { dependsOn(nativeAssets) }

// Keep publishing local. Only the files for this immutable version belong in the portable repository.
val winkVersion = "0.1.3-development"
val versionPath = "dev/trywink/wink/$winkVersion"
val staging = layout.buildDirectory.dir("wink-maven")
val candidate = staging.map { it.dir(versionPath) }
val packaged = rootProject.file("maven/$versionPath")
val artifacts = listOf("aar", "pom", "module").map { "wink-$winkVersion.$it" }

publishing {
    publications {
        register<MavenPublication>("wink") {
            groupId = "dev.trywink"
            artifactId = "wink"
            version = winkVersion
            afterEvaluate { from(components["debug"]) }
            pom {
                name.set("Wink for Android")
                licenses {
                    license {
                        name.set("Wink Software License 1.0")
                        comments.set("Included in the AAR at assets/dev.trywink/LICENSE.md")
                    }
                }
            }
        }
    }
    repositories {
        maven {
            name = "staging"
            url = uri(staging)
        }
    }
}

tasks.configureEach {
    if (name.startsWith("publish")) enabled = false
}
