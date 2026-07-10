buildscript {
    repositories {
        google()
        mavenCentral()
    }
    dependencies {
        classpath("com.android.tools.build:gradle:8.11.0")
        // Kotlin 2.2: billing-ktx 8.3.0 (purchases plugin) ships Kotlin 2.2
        // metadata + stdlib 2.2.x, which a 1.9 compiler cannot read. 2.x reads
        // all older metadata, so the other Kotlin plugins are unaffected.
        classpath("org.jetbrains.kotlin:kotlin-gradle-plugin:2.2.10")
        // FCM (push): the google-services plugin processes google-services.json.
        // The app module applies it ONLY when that file is present (see
        // app/build.gradle.kts), so dev builds without Firebase still work.
        classpath("com.google.gms:google-services:4.4.2")
    }
}

allprojects {
    repositories {
        google()
        mavenCentral()
    }
}

tasks.register("clean").configure {
    delete("build")
}

