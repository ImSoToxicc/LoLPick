// Fenêtre de LoLPick : WebView2 dans une fenêtre sans cadre Windows, comme une app Tauri.
// La page dessine sa propre barre de titre (logo + boutons) et pilote la fenêtre par
// window.ipc.postMessage("drag" | "minimize" | "close"). Taille fixe (pas de redimensionnement).
// LoLPick (Node) la lance et lui écrit sur stdin : "show" (ramener devant) ou "close".
// Si stdin se ferme (LoLPick arrêté), la fenêtre se ferme aussi.
#![windows_subsystem = "windows"]

use std::io::BufRead;
use std::path::PathBuf;

use tao::dpi::{LogicalSize, PhysicalPosition};
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder};
use tao::platform::windows::{IconExtWindows, WindowBuilderExtWindows};
use tao::window::{Icon, WindowBuilder};
use wry::http::Request;
use wry::{WebContext, WebViewBuilder};

enum UserEvent {
    Ipc(String),
    Stdin(String),
    StdinClosed,
}

fn arg(name: &str) -> Option<String> {
    let args: Vec<String> = std::env::args().collect();
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1).cloned())
}

fn num(name: &str, default: f64) -> f64 {
    arg(name).and_then(|v| v.parse().ok()).unwrap_or(default)
}

fn main() -> wry::Result<()> {
    let url = arg("--url").unwrap_or_else(|| "http://localhost:8787/pc.html".into());
    let data_dir = arg("--data-dir").map(PathBuf::from);
    let icon = arg("--icon").and_then(|p| Icon::from_path(p, None).ok());

    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let window = WindowBuilder::new()
        .with_title("LoLPick")
        // Taille fixe : ni redimensionnement par les bords, ni agrandissement.
        .with_inner_size(LogicalSize::new(num("--width", 420.0), num("--height", 700.0)))
        .with_resizable(false)
        .with_maximizable(false)
        .with_decorations(false)
        .with_undecorated_shadow(true)
        .with_window_icon(icon.clone())
        .with_taskbar_icon(icon)
        .with_visible(false)
        .build(&event_loop)
        .expect("création de la fenêtre");

    // Centrée sur l'écran courant.
    if let Some(monitor) = window.current_monitor() {
        let (m, p, w) = (monitor.size(), monitor.position(), window.outer_size());
        window.set_outer_position(PhysicalPosition::new(
            p.x + (m.width as i32 - w.width as i32) / 2,
            p.y + (m.height as i32 - w.height as i32) / 2,
        ));
    }

    let proxy = event_loop.create_proxy();
    let ipc_proxy = proxy.clone();
    let mut context = WebContext::new(data_dir);
    let webview = WebViewBuilder::new_with_web_context(&mut context)
        .with_url(url)
        .with_background_color((7, 11, 20, 255))
        .with_initialization_script("window.__LOLPICK_WINDOW__ = true;")
        .with_ipc_handler(move |req: Request<String>| {
            let _ = ipc_proxy.send_event(UserEvent::Ipc(req.body().clone()));
        })
        .build(&window)?;

    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines() {
            match line {
                Ok(l) => {
                    let _ = proxy.send_event(UserEvent::Stdin(l));
                }
                Err(_) => break,
            }
        }
        let _ = proxy.send_event(UserEvent::StdinClosed);
    });

    window.set_visible(true);
    window.set_minimized(false);
    window.set_focus();

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        let _ = &webview; // la WebView vit aussi longtemps que la boucle
        match event {
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => *control_flow = ControlFlow::Exit,
            Event::UserEvent(UserEvent::Ipc(msg)) => match msg.as_str() {
                "drag" => {
                    let _ = window.drag_window();
                }
                "minimize" => window.set_minimized(true),
                "close" => *control_flow = ControlFlow::Exit,
                _ => {}
            },
            Event::UserEvent(UserEvent::Stdin(cmd)) => match cmd.trim() {
                "show" => {
                    window.set_minimized(false);
                    window.set_visible(true);
                    window.set_focus();
                }
                "close" => *control_flow = ControlFlow::Exit,
                _ => {}
            },
            Event::UserEvent(UserEvent::StdinClosed) => *control_flow = ControlFlow::Exit,
            _ => {}
        }
    });
}
