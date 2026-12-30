// Icon in the notification area (lolpick-window.exe --tray): plain Windows calls, no WebView, so
// that what stays running next to LoLPick weighs a few megabytes only.
// Clicks go to stdout ("ready", "open", "reload", "quit"); LoLPick writes to stdin
// ("tip\t<text>", "balloon\t<title>\t<text>", "exit"). If LoLPick disappears, stdin closes and the
// icon goes away with it.
use std::cell::RefCell;
use std::io::{BufRead, Write};

use windows::core::{w, Result, HSTRING, PCWSTR};
use windows::Data::Xml::Dom::XmlDocument;
use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND};
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Registry::{RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ};
use windows::Win32::UI::Controls::{DRAWITEMSTRUCT, MEASUREITEMSTRUCT, ODS_SELECTED};
use windows::Win32::UI::HiDpi::*;
use windows::Win32::UI::Shell::*;
use windows::Win32::UI::WindowsAndMessaging::*;
use windows::UI::Notifications::{ToastNotification, ToastNotificationManager};

const APP_ID: PCWSTR = w!("LoLPick");
const WM_ICON: u32 = WM_APP + 1; // mouse or keyboard on the icon
const NIN_KEYSELECT: u32 = NIN_SELECT | 1; // Enter on the icon (missing from the crate)
const WM_LINE: u32 = WM_APP + 2; // line received from LoLPick (boxed String in lParam)
const RETRY_TIMER: usize = 1;

// Colours of LoLPick's interface (0x00BBGGRR).
const fn rgb(r: u32, g: u32, b: u32) -> COLORREF {
    COLORREF(r | g << 8 | b << 16)
}
const BG: COLORREF = rgb(15, 22, 36);
const HOVER: COLORREF = rgb(33, 46, 70);
const HOVER_DANGER: COLORREF = rgb(70, 30, 40);
const LINE: COLORREF = rgb(38, 50, 74);
const BORDER: COLORREF = rgb(74, 62, 44);
const TEXT: COLORREF = rgb(235, 231, 220);
const GOLD: COLORREF = rgb(240, 217, 160);
const MUTED: COLORREF = rgb(150, 160, 180);
const DANGER: COLORREF = rgb(255, 112, 126);

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Header,
    Separator,
    Normal,
    Danger,
}

#[derive(Clone)]
struct Item {
    kind: Kind,
    glyph: u16, // Segoe MDL2 Assets
    text: String,
    command: &'static str,
}

struct Tray {
    icon_path: String,
    tip: String,
    items: Vec<Item>,
    dpi: i32, // of the screen where the menu opens
    taskbar_created: u32,
}

// Windows calls the window procedure back while the menu is open: borrows stay short.
thread_local!(static TRAY: RefCell<Option<Tray>> = const { RefCell::new(None) });
fn tray<T>(f: impl FnOnce(&mut Tray) -> T) -> T {
    TRAY.with_borrow_mut(|t| f(t.as_mut().expect("tray state")))
}

fn send(line: &str) {
    let mut out = std::io::stdout();
    let _ = writeln!(out, "{line}").and_then(|_| out.flush());
}

pub fn run(arg: impl Fn(&str) -> Option<String>) -> Result<()> {
    let label = |name: &str, default: &str| arg(name).unwrap_or_else(|| default.into());
    let item = |kind, glyph, text, command| Item { kind, glyph, text, command };
    let separator = || item(Kind::Separator, 0, String::new(), "");
    let icon_path = arg("--icon").unwrap_or_default();
    register_identity(&icon_path);
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let instance = GetModuleHandleW(None)?.into();
        let class = WNDCLASSW { lpfnWndProc: Some(window_proc), hInstance: instance, lpszClassName: w!("LoLPickTray"), ..Default::default() };
        RegisterClassW(&class);
        TRAY.set(Some(Tray {
            icon_path,
            tip: "LoLPick".into(),
            items: vec![
                item(Kind::Header, 0xE7FC, "LoLPick".into(), ""),
                separator(),
                item(Kind::Normal, 0xE8A7, label("--open", "Open LoLPick"), "open"),
                item(Kind::Normal, 0xE72C, label("--reload", "Reload"), "reload"),
                separator(),
                item(Kind::Danger, 0xE7E8, label("--quit", "Quit LoLPick"), "quit"),
            ],
            dpi: 96,
            taskbar_created: RegisterWindowMessageW(w!("TaskbarCreated")),
        }));
        // Never shown. A real top-level window: "TaskbarCreated" is not sent to message-only ones.
        let hwnd = CreateWindowExW(WS_EX_TOOLWINDOW, class.lpszClassName, APP_ID, WS_POPUP, 0, 0, 0, 0, None, None, Some(instance), None)?;
        add_icon(hwnd);
        send("ready");

        let target = hwnd.0 as isize;
        std::thread::spawn(move || {
            let post = |line: String| {
                let _ = PostMessageW(Some(HWND(target as _)), WM_LINE, WPARAM(0), LPARAM(Box::into_raw(Box::new(line)) as isize));
            };
            std::io::stdin().lock().lines().map_while(|l| l.ok()).for_each(post);
            post("exit".into());
        });

        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).as_bool() {
            DispatchMessageW(&msg);
        }
    }
    Ok(())
}

// --- Icon ----------------------------------------------------------------------------------

fn wide<const N: usize>(text: &str) -> [u16; N] {
    let mut out = [0; N];
    // Never cut between the two halves of a character.
    let mut len = 0;
    for c in text.chars() {
        if len + c.len_utf16() >= N {
            break;
        }
        len += c.encode_utf16(&mut out[len..]).len();
    }
    out
}

fn icon_data(hwnd: HWND, flags: NOTIFY_ICON_DATA_FLAGS) -> NOTIFYICONDATAW {
    NOTIFYICONDATAW {
        cbSize: size_of::<NOTIFYICONDATAW>() as u32,
        hWnd: hwnd,
        uID: 1,
        uFlags: flags | NIF_SHOWTIP,
        uCallbackMessage: WM_ICON,
        szTip: wide(&tray(|t| t.tip.clone())),
        ..Default::default()
    }
}

// Just after Windows starts the taskbar may not be there yet: tried again until it is.
unsafe fn add_icon(hwnd: HWND) {
    let mut data = icon_data(hwnd, NIF_MESSAGE | NIF_ICON | NIF_TIP);
    let path = HSTRING::from(tray(|t| t.icon_path.clone()));
    let (cx, cy) = (GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON));
    data.hIcon = match LoadImageW(None, &path, IMAGE_ICON, cx, cy, LR_LOADFROMFILE) {
        Ok(handle) => HICON(handle.0),
        Err(_) => LoadIconW(None, IDI_APPLICATION).unwrap_or_default(),
    };
    // After a failed attempt that did work in the end, the icon exists already.
    if Shell_NotifyIconW(NIM_ADD, &data).as_bool() || Shell_NotifyIconW(NIM_MODIFY, &data).as_bool() {
        data.Anonymous.uVersion = NOTIFYICON_VERSION_4;
        let _ = Shell_NotifyIconW(NIM_SETVERSION, &data);
        let _ = KillTimer(Some(hwnd), RETRY_TIMER);
    } else {
        SetTimer(Some(hwnd), RETRY_TIMER, 2000, None);
    }
    let _ = DestroyIcon(data.hIcon);
}

unsafe fn on_line(hwnd: HWND, line: &str) {
    let mut parts = line.split('\t');
    match (parts.next().unwrap_or(""), parts.next(), parts.next()) {
        ("tip", Some(text), _) => {
            tray(|t| {
                t.tip = text.into();
                // The header of the menu shows the same state, without the name.
                let state = text.strip_prefix("LoLPick — ").unwrap_or(text);
                let mut chars = state.chars();
                t.items[0].text = chars.next().map(|c| c.to_uppercase().chain(chars).collect()).unwrap_or_default();
            });
            let _ = Shell_NotifyIconW(NIM_MODIFY, &icon_data(hwnd, NIF_TIP));
        }
        ("balloon", Some(title), Some(text)) => {
            if toast(title, text).is_err() {
                let mut data = icon_data(hwnd, NIF_INFO);
                data.szInfoTitle = wide(title);
                data.szInfo = wide(text);
                let _ = Shell_NotifyIconW(NIM_MODIFY, &data);
            }
        }
        ("exit", ..) => {
            let _ = Shell_NotifyIconW(NIM_DELETE, &icon_data(hwnd, NIF_MESSAGE));
            PostQuitMessage(0);
        }
        _ => {}
    }
}

// --- Notifications ---------------------------------------------------------------------------

// Notifications are shown under the name and icon declared here for "LoLPick" (per-user key,
// rewritten on every start to follow the icon's location).
fn register_identity(icon: &str) {
    let set = |name: PCWSTR, value: &str| unsafe {
        let value = HSTRING::from(value);
        let size = (value.len() as u32 + 1) * 2;
        let _ = RegSetKeyValueW(HKEY_CURRENT_USER, w!("Software\\Classes\\AppUserModelId\\LoLPick"), name, REG_SZ.0, Some(value.as_ptr() as _), size);
    };
    set(w!("DisplayName"), "LoLPick");
    set(w!("IconUri"), icon);
    set(w!("IconBackgroundColor"), "FF070B14");
    unsafe {
        let _ = SetCurrentProcessExplicitAppUserModelID(APP_ID);
    }
}

fn toast(title: &str, text: &str) -> Result<()> {
    let esc = |s: &str| s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    let xml = XmlDocument::new()?;
    xml.LoadXml(&HSTRING::from(format!(
        "<toast><visual><binding template='ToastGeneric'><text>{}</text><text>{}</text></binding></visual></toast>",
        esc(title),
        esc(text)
    )))?;
    ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from("LoLPick"))?.Show(&ToastNotification::CreateToastNotification(&xml)?)
}

// --- Menu --------------------------------------------------------------------------------------
// A standard Windows menu (keyboard, screen readers), drawn in LoLPick's colours.

fn px(size: i32) -> i32 {
    tray(|t| size * t.dpi / 96)
}

unsafe fn font(kind: Kind, glyph: bool) -> HFONT {
    let (size, weight, face) = match (glyph, kind) {
        (true, _) => (100, 400, w!("Segoe MDL2 Assets")),
        (_, Kind::Header) => (97, 600, w!("Segoe UI")),
        _ => (97, 400, w!("Segoe UI")),
    };
    let height = -tray(|t| size * t.dpi / 720); // tenths of a point
    CreateFontW(height, 0, 0, 0, weight, 0, 0, 0, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, 0, face)
}

unsafe fn show_menu(hwnd: HWND, x: i32, y: i32) {
    let (mut dpi, mut same) = (96, 96);
    let _ = GetDpiForMonitor(MonitorFromPoint(POINT { x, y }, MONITOR_DEFAULTTONEAREST), MDT_EFFECTIVE_DPI, &mut dpi, &mut same);
    let items = tray(|t| {
        t.dpi = dpi as i32;
        t.items.clone()
    });
    let Ok(menu) = CreatePopupMenu() else { return };
    for (i, item) in items.iter().enumerate() {
        let flags = match item.kind {
            Kind::Header => MF_OWNERDRAW | MF_DISABLED,
            Kind::Separator => MF_OWNERDRAW | MF_SEPARATOR,
            _ => MF_OWNERDRAW,
        };
        let _ = AppendMenuW(menu, flags, i + 1, PCWSTR(i as *const u16));
    }
    let background = CreateSolidBrush(BG);
    let info = MENUINFO { cbSize: size_of::<MENUINFO>() as u32, fMask: MIM_BACKGROUND | MIM_STYLE, dwStyle: MNS_NOCHECK, hbrBack: background, ..Default::default() };
    let _ = SetMenuInfo(menu, &info);
    // In the foreground, otherwise the menu would not close on a click elsewhere.
    let _ = SetForegroundWindow(hwnd);
    let chosen = TrackPopupMenuEx(menu, (TPM_RETURNCMD | TPM_RIGHTBUTTON | TPM_BOTTOMALIGN).0, x, y, hwnd, None).0;
    let _ = PostMessageW(Some(hwnd), WM_NULL, WPARAM(0), LPARAM(0));
    let _ = DestroyMenu(menu);
    let _ = DeleteObject(background.into());
    if let Some(item) = usize::try_from(chosen - 1).ok().and_then(|i| items.get(i)) {
        send(item.command);
    }
}

unsafe fn measure(m: &mut MEASUREITEMSTRUCT) {
    let item = tray(|t| t.items[m.itemData].clone());
    if item.kind == Kind::Separator {
        m.itemHeight = px(7) as u32;
        return;
    }
    let dc = GetDC(None);
    let font = font(item.kind, false);
    let old = SelectObject(dc, font.into());
    let mut area = RECT::default();
    DrawTextW(dc, &mut item.text.encode_utf16().collect::<Vec<_>>(), &mut area, DT_CALCRECT | DT_SINGLELINE | DT_NOPREFIX);
    SelectObject(dc, old);
    let _ = DeleteObject(font.into());
    ReleaseDC(None, dc);
    m.itemWidth = (area.right + px(44 + 24)) as u32;
    m.itemHeight = (area.bottom + px(16)) as u32;
}

unsafe fn draw(d: &DRAWITEMSTRUCT) {
    let item = tray(|t| t.items[d.itemData].clone());
    let (dc, r) = (d.hDC, d.rcItem);
    let fill = |area: &RECT, color| {
        let brush = CreateSolidBrush(color);
        FillRect(dc, area, brush);
        let _ = DeleteObject(brush.into());
    };
    fill(&r, BG);
    if item.kind == Kind::Separator {
        let y = (r.top + r.bottom) / 2;
        return fill(&RECT { left: r.left + px(12), top: y, right: r.right - px(12), bottom: y + px(1) }, LINE);
    }
    let hover = d.itemState.0 & ODS_SELECTED.0 != 0 && item.kind != Kind::Header;
    if hover {
        let color = if item.kind == Kind::Danger { HOVER_DANGER } else { HOVER };
        let (brush, pen) = (CreateSolidBrush(color), CreatePen(PS_SOLID, 1, color));
        let old = (SelectObject(dc, brush.into()), SelectObject(dc, pen.into()));
        let _ = RoundRect(dc, r.left + px(4), r.top + px(1), r.right - px(4), r.bottom - px(1), px(10), px(10));
        SelectObject(dc, old.0);
        SelectObject(dc, old.1);
        let _ = DeleteObject(brush.into());
        let _ = DeleteObject(pen.into());
    }
    let color = match (item.kind, hover) {
        (Kind::Header, _) => GOLD,
        (Kind::Danger, true) => DANGER,
        (_, true) => GOLD,
        _ => TEXT,
    };
    SetBkMode(dc, TRANSPARENT);
    let write = |text: &mut [u16], glyph: bool, left: i32, right: i32, color, align| {
        let font = font(item.kind, glyph);
        let old = SelectObject(dc, font.into());
        SetTextColor(dc, color);
        DrawTextW(dc, text, &mut RECT { left, right, ..r }, align | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
        SelectObject(dc, old);
        let _ = DeleteObject(font.into());
    };
    let glyph_color = if hover || item.kind == Kind::Header { color } else { MUTED };
    write(&mut [item.glyph], true, r.left + px(14), r.left + px(32), glyph_color, DT_CENTER);
    write(&mut item.text.encode_utf16().collect::<Vec<_>>(), false, r.left + px(42), r.right, color, DT_LEFT);
}

unsafe extern "system" fn window_proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    match msg {
        WM_ICON => match lparam.0 as u32 & 0xFFFF {
            NIN_SELECT | NIN_KEYSELECT => send("open"),
            WM_CONTEXTMENU => show_menu(hwnd, wparam.0 as i16 as i32, (wparam.0 >> 16) as i16 as i32),
            _ => {}
        },
        WM_LINE => on_line(hwnd, &Box::from_raw(lparam.0 as *mut String)),
        WM_TIMER => add_icon(hwnd),
        WM_MEASUREITEM => measure(&mut *(lparam.0 as *mut MEASUREITEMSTRUCT)),
        WM_DRAWITEM => draw(&*(lparam.0 as *const DRAWITEMSTRUCT)),
        // The menu has just opened: rounded corners and gold border (Windows 11; ignored elsewhere).
        WM_ENTERIDLE => {
            let menu = HWND(lparam.0 as _);
            let _ = DwmSetWindowAttribute(menu, DWMWA_WINDOW_CORNER_PREFERENCE, &DWMWCP_ROUND as *const _ as _, 4);
            let _ = DwmSetWindowAttribute(menu, DWMWA_BORDER_COLOR, &BORDER as *const _ as _, 4);
        }
        // Explorer restarted: the icon has to be added again.
        _ if TRAY.with_borrow(|t| t.as_ref().is_some_and(|t| t.taskbar_created == msg)) => add_icon(hwnd),
        _ => return DefWindowProcW(hwnd, msg, wparam, lparam),
    }
    LRESULT((msg == WM_MEASUREITEM || msg == WM_DRAWITEM) as isize)
}
