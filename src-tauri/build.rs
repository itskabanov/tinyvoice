fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        let sources = ["src/macos_insert.m", "src/macos_fn.m", "src/macos_meter.m"];
        for source in sources {
            println!("cargo:rerun-if-changed={source}");
        }
        println!("cargo:rustc-link-lib=framework=ApplicationServices");
        println!("cargo:rustc-link-lib=framework=AppKit");
        cc::Build::new()
            .flag("-fobjc-arc")
            .files(sources)
            .compile("tinyvoice_macos");
    }
    tauri_build::build()
}
