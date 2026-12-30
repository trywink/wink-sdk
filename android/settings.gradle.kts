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
            forRepository { maven { url = uri("maven") } }
            filter { includeModule("dev.trywink", "wink") }
        }
        google()
        mavenCentral()
    }
}

rootProject.name = "WinkAndroid"
include(":wink", ":example")
