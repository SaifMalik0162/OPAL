use std::env;
use std::path::PathBuf;
use std::process::Command;

fn build_music_kit() {
    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("macos") {
        return;
    }

    let manifest_dir = PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").expect("manifest dir"));
    let output_dir = PathBuf::from(env::var_os("OUT_DIR").expect("output dir"));
    let swift_source = manifest_dir.join("native/opal_music.swift");
    let object_path = output_dir.join("opal_music.o");
    let archive_path = output_dir.join("libopal_music.a");
    let architecture = match env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
        Ok("aarch64") => "arm64",
        Ok("x86_64") => "x86_64",
        target => panic!("Unsupported macOS target for MusicKit: {target:?}"),
    };
    let deployment_target = if architecture == "arm64" {
        "arm64-apple-macosx14.0"
    } else {
        "x86_64-apple-macosx14.0"
    };
    let sdk_path = Command::new("xcrun")
        .args(["--show-sdk-path", "--sdk", "macosx"])
        .output()
        .expect("xcrun is required to build the macOS MusicKit bridge");
    assert!(sdk_path.status.success(), "Could not find the macOS SDK");
    let sdk_path = String::from_utf8(sdk_path.stdout).expect("SDK path is UTF-8");
    let sdk_path = sdk_path.trim();
    let swiftc_path = Command::new("xcrun")
        .args(["--find", "swiftc"])
        .output()
        .expect("xcrun is required to locate the Swift toolchain");
    assert!(swiftc_path.status.success(), "Could not locate swiftc");
    let swiftc_path = PathBuf::from(
        String::from_utf8(swiftc_path.stdout)
            .expect("swiftc path is UTF-8")
            .trim(),
    );
    let toolchain_swift_libraries = swiftc_path
        .parent()
        .and_then(|bin| bin.parent())
        .expect("swiftc is inside the Xcode toolchain")
        .join("lib/swift/macosx");
    assert!(toolchain_swift_libraries.is_dir(), "Swift runtime libraries are missing");

    let status = Command::new("xcrun")
        .args([
            "swiftc",
            "-target",
            deployment_target,
            "-sdk",
            sdk_path,
            "-module-cache-path",
        ])
        .arg(output_dir.join("swift-module-cache"))
        .args(["-c", "-parse-as-library", "-module-name", "OpalMusic"])
        .arg(&swift_source)
        .args(["-o"])
        .arg(&object_path)
        .status()
        .expect("Could not launch swiftc for the MusicKit bridge");
    assert!(status.success(), "Could not compile the macOS MusicKit bridge");

    let status = Command::new("ar")
        .arg("crs")
        .arg(&archive_path)
        .arg(&object_path)
        .status()
        .expect("Could not launch ar for the MusicKit bridge");
    assert!(status.success(), "Could not archive the macOS MusicKit bridge");

    println!("cargo:rerun-if-changed={}", swift_source.display());
    println!("cargo:rustc-link-search=native={}", output_dir.display());
    println!("cargo:rustc-link-lib=static=opal_music");
    println!("cargo:rustc-link-lib=framework=MusicKit");
    println!("cargo:rustc-link-lib=framework=Foundation");
    println!("cargo:rustc-link-search=native={}", toolchain_swift_libraries.display());
    for library in [
        "swiftCompatibility50",
        "swiftCompatibility51",
        "swiftCompatibility56",
        "swiftCompatibilityConcurrency",
        "swiftCompatibilityDynamicReplacements",
        "swiftCompatibilityPacks",
    ] {
        if toolchain_swift_libraries.join(format!("lib{library}.a")).is_file() {
            println!("cargo:rustc-link-lib=static={library}");
        }
    }
    println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
}

fn main() {
    println!("cargo:rerun-if-env-changed=OPAL_BUILD_COMMIT");
    println!("cargo:rerun-if-env-changed=MACOSX_DEPLOYMENT_TARGET");
    let commit = std::env::var("OPAL_BUILD_COMMIT").unwrap_or_else(|_| "unknown".to_string());
    println!("cargo:rustc-env=OPAL_BUILD_COMMIT={commit}");
    build_music_kit();
    tauri_build::build()
}
