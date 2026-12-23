//! Paints the Windows title bar in the app's cream so it matches the toolbar instead of
//! following the system's black or white. Windows 11 honors the caption color; Windows 10
//! ignores it and keeps the light bar the config asks for. Nothing to do on macOS.

#[cfg(windows)]
pub fn tint(window: &tauri::WebviewWindow) {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_CAPTION_COLOR, DWMWA_TEXT_COLOR};

    let Ok(handle) = window.window_handle() else { return };
    let RawWindowHandle::Win32(win32) = handle.as_raw() else { return };
    let hwnd = HWND(win32.hwnd.get() as *mut core::ffi::c_void);

    // COLORREF is 0x00BBGGRR.
    let cream: u32 = 0x00F0FAFF;  // #fffaf0, the toolbar
    let ink: u32 = 0x00242A2B;    // #2b2a24
    let line: u32 = 0x00A3C3D4;   // #d4c3a3
    unsafe {
        for (attr, value) in [(DWMWA_CAPTION_COLOR, cream), (DWMWA_TEXT_COLOR, ink), (DWMWA_BORDER_COLOR, line)] {
            // Fails harmlessly on Windows 10, which predates these attributes.
            let _ = DwmSetWindowAttribute(hwnd, attr, &value as *const u32 as *const core::ffi::c_void, std::mem::size_of::<u32>() as u32);
        }
    }
}

#[cfg(not(windows))]
pub fn tint(_window: &tauri::WebviewWindow) {}
