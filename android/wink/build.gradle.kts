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

// Explicit opt-in only. Ordinary debug artifacts never include the synthetic delivery client.
val lab = providers.gradleProperty("winkLoopback").orNull == "true"
android.sourceSets.getByName(if (lab) "debug" else "test").kotlin.directories.add("src/lab/java")

dependencies {
    testImplementation("junit:junit:4.13.2")
    val provider = providers.gradleProperty("winkTestProvider").orNull
    val scope = if (lab) "debugImplementation" else "testImplementation"
    if (provider == null) add(scope, "org.bouncycastle:bcprov-jdk18on:1.81")
    else add(scope, files(provider))
    add(scope, "com.google.code.gson:gson:2.11.0") { isTransitive = false }
}

val nativeAssets by tasks.registering(Sync::class) {
    into(layout.buildDirectory.dir("generated/winkAssets/dev.trywink"))
    from("../../LICENSE.md")
    val iosFonts = rootProject.file("../ios/Sources/Wink/Fonts")
    val originalFonts = rootProject.file("../Sources/Wink/Fonts")
    from(if (iosFonts.isDirectory) iosFonts else originalFonts) {
        include("Inter-Regular.ttf", "Inter-SemiBold.ttf", "SpaceGrotesk-Bold.ttf", "LICENSE-*.txt")
    }
}
android.sourceSets.getByName("main").assets.srcDir(layout.buildDirectory.dir("generated/winkAssets").get().asFile)
tasks.named("preBuild").configure { dependsOn(nativeAssets) }

// Keep publishing local. Only the files for this immutable version belong in the portable repository.
val winkVersion = "0.1.5"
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

if (lab) {
    tasks.configureEach {
        if (name.startsWith("publish") || name == "packageWink") enabled = false
    }
}
val stageWink = "publishWinkPublicationToStagingRepository"
tasks.register<Copy>("packageWink") {
    group = "distribution"
    description = "Refresh the prebuilt Android library and its dependency metadata."
    dependsOn(stageWink)
    from(candidate) { include(artifacts) }
    into(packaged)
}

tasks.register("verifyWink") {
    group = "verification"
    description = "Check that the prebuilt Android library matches this checkout."
    dependsOn(stageWink)
    doLast {
        check(packaged.list()?.toSet() == artifacts.toSet()) { "Expected exactly $artifacts in $packaged" }
        for (name in artifacts) {
            val fresh = candidate.get().file(name).asFile
            check(fresh.readBytes().contentEquals(packaged.resolve(name).readBytes())) {
                "Stale prebuilt file $name. Run :wink:packageWink and review the changes."
            }
        }
    }
}
