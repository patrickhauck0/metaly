// Sem janela de console no Windows em build release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    metaly_lib::run()
}
