// LoLPick's window: WebView2 inside a frameless Windows window, like a Tauri app.
// The page draws its own title bar (logo + buttons) and drives the window with
// window.ipc.postMessage("drag" | "minimize" | "close"). Fixed size (no resizing).
// LoLPick (Node) starts it and writes to its stdin: "show" (bring to front) or "close".
// If stdin closes (LoLPick stopped), the window closes too.
// With --tray the same program shows the notification area icon instead (tray.rs).
#![windows_subsystem = "windows"]

mod tray;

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
    ShowFallback,
    Stdin(String),
    StdinClosed,
}

fn arg(name: &str) -> Option<String> {
    let args: Vec<String> = std::env::args().collect();
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1).cloned())
}

fn main() -> wry::Result<()> {
    if std::env::args().any(|a| a == "--tray") {
        if let Err(e) = tray::run(arg) {
            eprintln!("{e}");
            std::process::exit(1);
        }
        return Ok(());
    }
    let url = arg("--url").unwrap_or_else(|| "http://localhost:8787/pc.html".into());
    let data_dir = arg("--data-dir").map(PathBuf::from);
    let icon = arg("--icon").and_then(|p| Icon::from_path(p, None).ok());

    let width = 420.0;
    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let window = WindowBuilder::new()
        .with_title("LoLPick")
        // Fixed size: no resizing from the edges, no maximising.
        // The page then adjusts the height to its content ("size:<height>").
        .with_inner_size(LogicalSize::new(width, 700.0))
        .with_resizable(false)
        .with_maximizable(false)
        .with_decorations(false)
        .with_undecorated_shadow(true)
        .with_window_icon(icon.clone())
        .with_taskbar_icon(icon)
        .with_visible(false)
        .build(&event_loop)
        .expect("window creation");

    // Centred on the current screen.
    let center = |window: &tao::window::Window| {
        if let Some(monitor) = window.current_monitor() {
            let (m, p, w) = (monitor.size(), monitor.position(), window.outer_size());
            window.set_outer_position(PhysicalPosition::new(
                p.x + (m.width as i32 - w.width as i32) / 2,
                p.y + (m.height as i32 - w.height as i32) / 2,
            ));
        }
    };
    center(&window);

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

    // The window appears once the page has sent its height (no visible jump),
    // or after 2 s if it does not.
    let fallback = event_loop.create_proxy();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(2));
        let _ = fallback.send_event(UserEvent::ShowFallback);
    });
    let mut shown = false;
    let show_first = move |window: &tao::window::Window, shown: &mut bool| {
        if !*shown {
            *shown = true;
            center(window);
            window.set_visible(true);
            window.set_minimized(false);
            window.set_focus();
        }
    };

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        let _ = &webview; // the WebView lives as long as the loop
        match event {
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => *control_flow = ControlFlow::Exit,
            Event::UserEvent(UserEvent::Ipc(msg)) => match msg.as_str() {
                "drag" => {
                    let _ = window.drag_window();
                }
                "minimize" => window.set_minimized(true),
                "close" => *control_flow = ControlFlow::Exit,
                // Content height (CSS px = logical px): the window matches it.
                m if m.starts_with("size:") => {
                    if let Ok(h) = m[5..].parse::<f64>() {
                        window.set_inner_size(LogicalSize::new(width, h.clamp(200.0, 2000.0)));
                        show_first(&window, &mut shown);
                    }
                }
                _ => {}
            },
            Event::UserEvent(UserEvent::ShowFallback) => show_first(&window, &mut shown),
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
