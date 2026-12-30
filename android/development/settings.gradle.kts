pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
    plugins {
        id("com.android.library") version "9.1.0"
        id("com.android.application") version "9.1.0"
    }
}

dependencyResolutionManagement {
    repositories {
        exclusiveContent {
            forRepository {
                ivy {
                    val offline = providers.gradleProperty("winkOfflineProviderRepository").orNull
                    url = uri(offline ?: "https://github.com/trywink/wink-transfer/releases/download")
                    patternLayout { artifact("[revision]/[artifact]-[revision].[ext]") }
                    metadataSources { artifact() }
                }
            }
            filter { includeVersion("dev.trywink", "wink-transfer-android", "0.1.6") }
        }
        providers.gradleProperty("winkOfflineProviderRepository").orNull?.let { offline ->
            exclusiveContent {
                forRepository { maven { url = uri(offline) } }
                filter { includeVersion("org.bouncycastle", "bcprov-jdk18on", "1.81") }
            }
        }
        google()
        mavenCentral()
    }
}
rootProject.name = "wink"
